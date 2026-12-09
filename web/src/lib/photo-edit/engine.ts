/**
 * Draws a photograph through a recipe, on the GPU.
 *
 * WebGL2, three steps per frame:
 *
 *   1. luma   The photograph's brightness, small (BASE_EDGE on the long side),
 *             as log2 luminance, with its darkest channel beside it. Shadows,
 *             Highlights and Clarity act on this rather than on each pixel, so
 *             a dark coat in a bright room is treated as part of the room and
 *             keeps its texture; Dehaze reads the haze from the dark channel.
 *   2. blur   That, blurred, in two passes.
 *   3. develop Every pixel of the result, in Lightroom's order:
 *             where it comes from (crop, straighten, perspective, distortion);
 *             detail read from its neighbours (noise, colour noise, fringes,
 *             texture, sharpening); white balance, calibration, lens
 *             vignetting, exposure, dehaze; the local tones and clarity;
 *             Whites, Blacks, Contrast; the curve; the colour mixer; Vibrance
 *             and Saturation; black and white; colour grading; then the
 *             vignette and grain over the finished picture.
 *
 * Masks (masks.ts) weigh each pixel up to eight times: their brushes and
 * gradients are drawn into one layer each of a texture array, their colour
 * and brightness ranges are read from the pixel itself, and each mask's
 * sliders are added to the photo's own in proportion.
 *
 * The base is always built from the same small copy, whatever size is being
 * drawn, so the editor's preview and a saved full-size copy agree.
 *
 * Arithmetic happens in linear light; the photograph is taken to be sRGB.
 * Curves, the mixer and grading work on a perceptual copy (gamma 2.2), as the
 * sliders are judged by eye.
 */
import { CURVE_SIZE, bakeCurves, curvesInUse } from './curve';
import { calibrationMatrix, effectsFrom, gradingFrom, mixerFrom, needsNeighbours, whiteBalanceGains } from './develop';

export { whiteBalanceGains };
import { type Geometry, mat3ToGl, outputSize, sourceMapping, sourcePoint, warpFrom } from './geometry';
import { MAX_MASKS, MAX_SAMPLES, maskUniforms, type Mask, type MaskUniforms } from './masks';
import { drawShapes, maskSize, shapeKey, type MatteSet } from './masks-raster';
import type { Recipe } from './recipe';

/** Long edge of the brightness base. */
const BASE_EDGE = 160;
/** Long edge of the copy the histogram is counted on. */
const HISTOGRAM_EDGE = 256;
/** Long edge of the copy kept on the CPU, for the colour pickers. */
const PICK_EDGE = 384;
/** Largest square drawn at once when saving. */
const EXPORT_TILE = 2048;
/** How much of the base is the blurred neighbourhood rather than the pixel itself. */
const LOCALITY = 0.65;
/** How far, in stops, a pixel may differ from its neighbourhood before it stops leaning on it. */
const EDGE_STOPS = 0.9;
/** The base stores log2 luminance from LOG_FLOOR to LOG_FLOOR + LOG_SPAN. */
const LOG_FLOOR = -14;
const LOG_SPAN = 16;

export class EditorUnsupported extends Error {
  constructor() {
    super('This computer’s graphics can’t run the editor.');
    this.name = 'EditorUnsupported';
  }
}

export interface Histogram {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  luma: Uint32Array;
  /** Share of pixels at pure black / pure white in any channel. */
  clippedShadows: number;
  clippedHighlights: number;
}

export interface Size {
  width: number;
  height: number;
}

const VERTEX = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const COMMON = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outColor;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 toLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
vec4 pack(float v) {
  v = clamp(v, 0.0, 1.0) * 255.0;
  return vec4(floor(v) / 255.0, fract(v), 0.0, 1.0);
}
float unpack(vec4 p) { return p.r + p.g / 255.0; }
`;

const LUMA = `${COMMON}
uniform sampler2D uSrc;
uniform vec3 uGains;
void main() {
  vec3 c = toLinear(texture(uSrc, vUv).rgb) * uGains;
  float l = log2(max(lum(c), 1e-5));
  vec4 p = pack((l - (${LOG_FLOOR.toFixed(1)})) / ${LOG_SPAN.toFixed(1)});
  // The dark channel, square-rooted so 8 bits keep the deep end.
  float dark = sqrt(clamp(min(c.r, min(c.g, c.b)), 0.0, 1.0));
  outColor = vec4(p.rg, dark, 1.0);
}`;

const BLUR = `${COMMON}
uniform sampler2D uTex;
uniform vec2 uStep;
uniform float uWeights[9];
void main() {
  vec4 t = texture(uTex, vUv);
  float v = unpack(t) * uWeights[0];
  float d = t.b * uWeights[0];
  for (int i = 1; i < 9; i++) {
    vec2 o = uStep * float(i);
    vec4 a = texture(uTex, vUv + o);
    vec4 b = texture(uTex, vUv - o);
    v += (unpack(a) + unpack(b)) * uWeights[i];
    d += (a.b + b.b) * uWeights[i];
  }
  outColor = vec4(pack(v).rg, d, 1.0);
}`;

const DEVELOP = `${COMMON}
uniform sampler2D uSrc;
uniform sampler2D uBase;
uniform sampler2D uCurve;
uniform mat3 uOutToCentred;
uniform mat3 uCentredToSource;
uniform vec2 uHalf;
uniform float uBarrel;
uniform vec4 uTile;
uniform vec3 uGains;
uniform vec3 uBackground;
uniform float uExposure;
uniform float uContrast;
uniform float uHighlights;
uniform float uShadows;
uniform float uWhites;
uniform float uBlacks;
uniform float uVibrance;
uniform float uSaturation;
uniform float uMono;
uniform float uBypass;

uniform vec2 uTexel;
uniform float uSrcScale;
uniform float uMaxLod;
uniform vec4 uSharpen;
uniform vec3 uNoise;
uniform vec3 uColourNoise;
uniform float uTexture;
uniform vec3 uFringe;
uniform vec4 uFringeHues;

uniform mat3 uCalibration;
uniform float uShadowTint;
uniform vec2 uLensVignette;
uniform float uDehaze;
uniform float uClarity;
uniform float uCurveOn;
uniform float uMixHue[8];
uniform float uMixSat[8];
uniform float uMixLum[8];
uniform float uGrey[8];
uniform float uMixOn;
uniform vec3 uGrade[4];
uniform vec3 uGradeShape;
uniform vec4 uVignette;
uniform float uVignetteHighlights;
uniform float uOutAspect;
uniform vec3 uGrain;
uniform vec2 uOutPx;
uniform float uRenderScale;

uniform lowp sampler2DArray uMasks;
uniform int uMaskCount;
uniform vec4 uMaskInfo[${MAX_MASKS}];
uniform vec4 uMaskLight[${MAX_MASKS}];
uniform vec4 uMaskLight2[${MAX_MASKS}];
uniform vec4 uMaskLook[${MAX_MASKS}];
uniform vec4 uMaskDetail[${MAX_MASKS}];
uniform vec4 uMaskBright[${MAX_MASKS}];
uniform vec4 uMaskColour[${MAX_MASKS}];
uniform vec3 uMaskSamples[${MAX_MASKS * MAX_SAMPLES}];
uniform int uOverlay;
uniform vec3 uOverlayColour;

const float GAMMA = 2.2;
const float CENTRES[9] = float[9](0.0, 30.0, 60.0, 120.0, 180.0, 240.0, 270.0, 300.0, 360.0);

vec3 perceptual(vec3 c) { return pow(max(c, 0.0), vec3(1.0 / GAMMA)); }
vec3 linear(vec3 p) { return pow(max(p, 0.0), vec3(GAMMA)); }

float hueOf(vec3 p) {
  float hi = max(p.r, max(p.g, p.b));
  float lo = min(p.r, min(p.g, p.b));
  float d = hi - lo;
  if (d < 1e-5) return 0.0;
  float h;
  if (hi == p.r) h = mod((p.g - p.b) / d, 6.0);
  else if (hi == p.g) h = (p.b - p.r) / d + 2.0;
  else h = (p.r - p.g) / d + 4.0;
  return h * 60.0;
}

float satOf(vec3 p) {
  float hi = max(p.r, max(p.g, p.b));
  float lo = min(p.r, min(p.g, p.b));
  return hi > 1e-5 ? (hi - lo) / hi : 0.0;
}

/** p turned about the grey axis; positive turns red toward yellow. */
vec3 turnHue(vec3 p, float radians) {
  vec3 k = vec3(0.57735027);
  float c = cos(radians);
  float s = sin(radians);
  return p * c + cross(k, p) * s + k * dot(k, p) * (1.0 - c);
}

/** The two mixer colours either side of a hue, and how far between. */
void bands(float h, out int a, out int b, out float t) {
  a = 0; b = 1; t = 0.0;
  for (int i = 0; i < 8; i++) {
    if (h >= CENTRES[i] && h < CENTRES[i + 1]) {
      a = i;
      b = (i + 1) % 8;
      t = (h - CENTRES[i]) / (CENTRES[i + 1] - CENTRES[i]);
      return;
    }
  }
}

/** 1 inside a hue band [from, to] (degrees), easing off over 15° each side. */
float inBand(float h, float from, float to) {
  return smoothstep(from - 15.0, from, h) * (1.0 - smoothstep(to, to + 15.0, h));
}

vec3 hueColour(float radians) {
  float h = radians / 6.2831853 * 6.0;
  return clamp(abs(mod(h + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
}

float hash(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)) + 65536);
  uint h = (q.x * 1597334677u) ^ (q.y * 3812015801u);
  h = (h ^ (h >> 16u)) * 2246822519u;
  h ^= h >> 13u;
  return float(h) / 4294967295.0 * 2.0 - 1.0;
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

vec3 srcAt(vec2 uv) { return toLinear(texture(uSrc, uv).rgb); }
vec3 srcLod(vec2 uv, float lod) { return toLinear(textureLod(uSrc, uv, lod).rgb); }
float plum(vec3 c) { return pow(max(lum(c), 0.0), 1.0 / GAMMA); }

/**
 * Noise, colour noise, fringes, texture and sharpening: what needs the
 * neighbours. Local is what masks add here: texture, sharpening, noise.
 */
vec3 detail(vec2 s, vec3 c, vec3 local) {
  float l = max(lum(c), 1e-6);
  float noiseAmount = clamp(uNoise.x + local.z, 0.0, 1.0);
  float textureAmount = clamp(uTexture + local.x, -1.0, 1.0);
  float sharpenAmount = clamp(uSharpen.x + local.y, 0.0, 1.5);
  if (noiseAmount > 0.0) {
    float r = max(1.0, 1.5 * uSrcScale * (1.0 + noiseAmount));
    float sigma = mix(0.02, 0.18, noiseAmount) * (1.0 - 0.6 * uNoise.z);
    float pl = pow(l, 1.0 / GAMMA);
    float wsum = 1.0 + uNoise.y * 3.0;
    float acc = pl * wsum;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.7853982;
      float q = plum(srcAt(s + vec2(cos(a), sin(a)) * r * uTexel));
      float w = exp(-(q - pl) * (q - pl) / (2.0 * sigma * sigma));
      acc += q * w;
      wsum += w;
    }
    float nl = max(pow(acc / wsum, GAMMA), 1e-6);
    c *= nl / l;
    l = nl;
  }
  if (uColourNoise.x > 0.0) {
    float lod = clamp(log2(max(1.0, (2.0 + 10.0 * uColourNoise.x) * uSrcScale)), 0.0, uMaxLod);
    vec3 b = srcLod(s, lod);
    vec3 here = c / l;
    vec3 near = b / max(lum(b), 1e-6);
    float keep = uColourNoise.y * smoothstep(0.15, 0.6, length(here - near));
    float amount = uColourNoise.x * (1.0 - keep) * mix(0.75, 1.0, uColourNoise.z);
    c = l * mix(here, near, amount);
  }
  if (uFringe.x + uFringe.y + uFringe.z > 0.0) {
    float r = max(1.0, 2.0 * uSrcScale);
    float pl = pow(l, 1.0 / GAMMA);
    float edge = 0.0;
    edge = max(edge, abs(plum(srcAt(s + vec2(r, 0.0) * uTexel)) - pl));
    edge = max(edge, abs(plum(srcAt(s - vec2(r, 0.0) * uTexel)) - pl));
    edge = max(edge, abs(plum(srcAt(s + vec2(0.0, r) * uTexel)) - pl));
    edge = max(edge, abs(plum(srcAt(s - vec2(0.0, r) * uTexel)) - pl));
    float near = smoothstep(0.06, 0.22, edge);
    vec3 p = perceptual(c);
    float h = hueOf(p);
    float purple = max(uFringe.x, uFringe.z * 0.6) * inBand(h, uFringeHues.x, uFringeHues.y);
    float green = max(uFringe.y, uFringe.z * 0.6) * inBand(h, uFringeHues.z, uFringeHues.w);
    c = mix(c, vec3(l), clamp((purple + green) * near * smoothstep(0.1, 0.3, satOf(p)), 0.0, 1.0));
  }
  if (textureAmount != 0.0) {
    float r = max(1.0, 3.0 * uSrcScale);
    float lod = clamp(log2(r) - 0.5, 0.0, uMaxLod);
    float lb = 0.0;
    lb += lum(srcLod(s + vec2(r, r) * uTexel, lod));
    lb += lum(srcLod(s + vec2(-r, r) * uTexel, lod));
    lb += lum(srcLod(s + vec2(r, -r) * uTexel, lod));
    lb += lum(srcLod(s + vec2(-r, -r) * uTexel, lod));
    lb *= 0.25;
    float d = log2(l) - log2(max(lb, 1e-5));
    float nl = l * exp2(clamp(textureAmount * (textureAmount > 0.0 ? 0.9 : 0.7) * d, -1.5, 1.5));
    c *= nl / l;
    l = nl;
  }
  if (sharpenAmount > 0.0) {
    float r = max(0.6, uSharpen.y * uSrcScale);
    float pl = pow(l, 1.0 / GAMMA);
    float b = pl * 4.0;
    float grad = 0.0;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.7853982;
      float q = plum(srcAt(s + vec2(cos(a), sin(a)) * r * uTexel));
      b += q * ((i % 2 == 0) ? 2.0 : 1.0);
      grad = max(grad, abs(q - pl));
    }
    b /= 16.0;
    float d = pl - b;
    // Low Detail damps the big differences that turn into halos.
    d *= mix(1.0 / (1.0 + abs(d) * 25.0), 1.0, uSharpen.z);
    float mask = uSharpen.w > 0.0 ? smoothstep(uSharpen.w * 0.08, uSharpen.w * 0.08 + 0.04, grad) : 1.0;
    float nl = pow(max(pl + d * sharpenAmount * 1.6 * mask, 0.0), GAMMA);
    c *= nl / l;
  }
  return c;
}

float contrastCurve(float x, float k) {
  if (x > 1.0 || k == 0.0) return x;
  float s = x * x * (3.0 - 2.0 * x);
  float flat_ = 0.5 - sin(asin(1.0 - 2.0 * x) / 3.0);
  return k > 0.0 ? mix(x, s, k) : mix(x, flat_, -k);
}

vec3 softClip(vec3 c) {
  c = max(c, 0.0);
  float l = lum(c);
  if (l >= 1.0) return vec3(1.0);
  float m = max(c.r, max(c.g, c.b));
  if (m <= 1.0) return c;
  return l + (c - l) * ((1.0 - l) / (m - l));
}

float curveAt(float x, int channel) {
  float u = clamp(x, 0.0, 1.0) * ${((CURVE_SIZE - 1) / CURVE_SIZE).toFixed(6)} + ${(0.5 / CURVE_SIZE).toFixed(6)};
  return texture(uCurve, vec2(u, 0.5))[channel] + max(x - 1.0, 0.0);
}

/** Brightness, red against green, yellow against blue; as masks.ts measures colours. */
vec3 opponent(vec3 c) { return vec3(lum(c) * 0.5, c.r - c.g, (c.r + c.g) * 0.5 - c.b); }

/** How much a range part takes a pixel, folded into the mask's base and product as its mode says. */
void foldRange(float r, float mode, inout float base, inout float product) {
  if (mode < 1.5) base = max(base, r);
  else if (mode < 2.5) product *= r;
  else product *= 1.0 - r;
}

/** How much mask i covers source point s, whose own colour is srgb; before its Amount. See coverage() in masks.ts. */
float maskCover(int i, vec2 s, vec3 srgb) {
  vec4 info = uMaskInfo[i];
  vec4 det = uMaskDetail[i];
  vec4 shape = det.z + det.w > 0.5 ? textureLod(uMasks, vec3(s, float(i)), 0.0) : vec4(0.0);
  float base = det.z > 0.5 ? shape.r : 0.0;
  float product = 1.0 - shape.g;
  vec4 br = uMaskBright[i];
  if (br.w > 0.5) {
    float y = lum(srgb);
    foldRange(smoothstep(br.x - br.z, br.x, y) * (1.0 - smoothstep(br.y, br.y + br.z, y)), br.w, base, product);
  }
  vec4 co = uMaskColour[i];
  if (co.x > 0.5) {
    vec3 here = opponent(srgb);
    float r = 0.0;
    for (int j = 0; j < ${MAX_SAMPLES}; j++) {
      if (float(j) >= co.z) break;
      float d = length(here - opponent(uMaskSamples[i * ${MAX_SAMPLES} + j]));
      r = max(r, 1.0 - smoothstep(co.y * 0.4, co.y, d));
    }
    foldRange(r, co.x, base, product);
  }
  float m = (info.z > 0.5 ? base : 1.0) * product;
  return info.y > 0.5 ? 1.0 - m : m;
}

/** White balance gains, as whiteBalanceGains in develop.ts. */
vec3 balance(float t, float m) {
  vec3 g = exp2(vec3(0.45 * t, -0.3 * m, -0.45 * t));
  return g / lum(g);
}

void main() {
  vec2 o = uTile.xy + vUv * uTile.zw;
  vec3 q = uOutToCentred * vec3(o, 1.0);
  vec2 p = q.xy / q.z;
  float corner2 = dot(uHalf, uHalf);
  p *= 1.0 - uBarrel * dot(p, p) / corner2;
  vec2 s = (uCentredToSource * vec3(p, 1.0)).xy;
  if (q.z <= 0.0 || s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) {
    outColor = vec4(uBackground, 1.0);
    return;
  }
  vec3 src = texture(uSrc, s).rgb;
  if (uBypass > 0.5) {
    outColor = vec4(src, 1.0);
    return;
  }

  // What the masks add here, each weighed by how much of the pixel it covers.
  vec4 mLight = vec4(0.0);
  vec4 mLight2 = vec4(0.0);
  vec4 mLook = vec4(0.0);
  vec2 mDetail = vec2(0.0);
  float overlay = 0.0;
  for (int i = 0; i < ${MAX_MASKS}; i++) {
    if (i >= uMaskCount) break;
    float cover = maskCover(i, s, src);
    float w = cover * uMaskInfo[i].x;
    mLight += w * uMaskLight[i];
    mLight2 += w * uMaskLight2[i];
    mLook += w * uMaskLook[i];
    mDetail += w * uMaskDetail[i].xy;
    if (i == uOverlay) overlay = cover;
  }
  float exposure = uExposure + mLight.x;
  float contrast = clamp(uContrast + mLight.y, -1.0, 1.0);
  float highlights = uHighlights + mLight.z;
  float shadows = uShadows + mLight.w;
  float whites = uWhites + mLight2.x;
  float blacks = uBlacks + mLight2.y;
  float saturation = uSaturation + mLook.x;
  float clarity = uClarity + mLook.z;
  float dehaze = clamp(uDehaze + mLook.w, -1.0, 1.0);

  vec3 c = detail(s, toLinear(src), vec3(mLook.y, mDetail.x, mDetail.y));
  c = uCalibration * (c * uGains);
  if (mLight2.z != 0.0 || mLight2.w != 0.0) c *= balance(mLight2.z, mLight2.w);
  if (uLensVignette.x != 0.0) {
    float r = sqrt(dot(p, p) / corner2);
    c *= exp2(uLensVignette.x * pow(r, 2.0 + (uLensVignette.y - 0.5) * 4.0));
  }
  c *= exp2(exposure);

  vec4 baseTex = texture(uBase, s);
  if (dehaze > 0.0) {
    float dark = baseTex.b * baseTex.b * exp2(exposure);
    float t = 1.0 - dehaze * 0.85 * clamp(dark, 0.0, 0.95);
    c = max(c - 0.9 * (1.0 - t), 0.0) / max(t, 0.15);
  } else if (dehaze < 0.0) {
    float t = 1.0 + dehaze * 0.5;
    c = c * t + 0.75 * (1.0 - t);
  }

  float L = max(lum(c), 1e-6);
  float logL = log2(L);
  float base = unpack(baseTex) * ${LOG_SPAN.toFixed(1)} + (${LOG_FLOOR.toFixed(1)}) + exposure;
  // Edge-aware: a pixel far brighter or darker than its blurred surroundings
  // sits at an edge (sky beside a dark subject), and leaning on the blur
  // there paints a glow along it. So the blur counts less the more the pixel
  // differs from it, about a stop either way.
  float edge = logL - base;
  base = mix(logL, base, ${LOCALITY.toFixed(2)} * exp(-edge * edge * ${(1 / (2 * EDGE_STOPS * EDGE_STOPS)).toFixed(3)}));

  // Zones by the neighbourhood's brightness, 0 at middle grey.
  float z = base + 2.47;
  float shadowZone = 1.0 - smoothstep(-5.0, 0.5, z);
  float highlightZone = smoothstep(-1.0, 2.5, z);
  // Clarity: the pixel's difference from its neighbourhood, mostly in the midtones.
  float local = logL + clarity * 0.6 * (logL - base) * exp(-z * z / 8.0);
  float lifted = exp2(local + shadows * 1.8 * shadowZone + highlights * 1.4 * highlightZone);

  float x = pow(lifted, 1.0 / 2.2);
  x += blacks * 0.12 * (1.0 - smoothstep(0.0, 0.5, x));
  x += whites * 0.18 * smoothstep(0.35, 1.0, x);
  x = contrastCurve(max(x, 0.0), contrast);
  c *= pow(x, 2.2) / L;

  if (uShadowTint != 0.0) {
    c.g *= exp2(-uShadowTint * 0.3 * (1.0 - smoothstep(0.0, 0.35, plum(c))));
  }

  if (uCurveOn > 0.5) {
    vec3 pc = perceptual(c);
    c = linear(vec3(curveAt(pc.r, 0), curveAt(pc.g, 1), curveAt(pc.b, 2)));
  }

  if (uMixOn > 0.5 && uMono < 0.5) {
    vec3 pc = perceptual(c);
    float sat = satOf(pc);
    int a; int b; float t;
    bands(hueOf(pc), a, b, t);
    float hs = mix(uMixHue[a], uMixHue[b], t);
    float ss = mix(uMixSat[a], uMixSat[b], t);
    float ls = mix(uMixLum[a], uMixLum[b], t);
    float coloured = smoothstep(0.02, 0.2, sat);
    pc = turnHue(pc, hs * 0.5236 * coloured);
    float g = lum(pc);
    pc = g + (pc - g) * max(1.0 + ss * coloured, 0.0);
    pc *= exp2(ls * 0.9 * sat);
    c = linear(pc);
  }

  float l = lum(c);
  float hi = max(c.r, max(c.g, c.b));
  float lo = min(c.r, min(c.g, c.b));
  float sat = hi > 1e-6 ? (hi - lo) / hi : 0.0;
  float vib = uVibrance > 0.0 ? uVibrance * (1.0 - sat) : uVibrance;
  c = l + (c - l) * max(1.0 + saturation + vib, 0.0);
  if (uMono > 0.5) {
    float grey = lum(c);
    if (uMixOn > 0.5) {
      vec3 pc = perceptual(c);
      int a; int b; float t;
      bands(hueOf(pc), a, b, t);
      grey *= exp2(mix(uGrey[a], uGrey[b], t) * 1.2 * satOf(pc));
    }
    c = vec3(grey);
  }

  if (uGradeShape.z > 0.5) {
    vec3 pc = perceptual(c);
    float y = clamp(lum(pc), 0.0, 1.0);
    float split = 0.5 - uGradeShape.y * 0.25;
    float w = 0.2 + uGradeShape.x * 0.45;
    float sw = 1.0 - smoothstep(0.0, split + w * 0.5, y);
    float hw = smoothstep(split - w * 0.5, 1.0, y);
    float weights[4] = float[4](sw, clamp(1.0 - sw - hw, 0.0, 1.0), hw, 1.0);
    for (int i = 0; i < 4; i++) {
      vec3 zone = uGrade[i];
      if (zone.y > 0.0) {
        vec3 tint = hueColour(zone.x);
        pc += weights[i] * zone.y * 0.22 * (tint - lum(tint));
      }
      pc *= 1.0 + weights[i] * zone.z * 0.35;
    }
    c = linear(pc);
  }

  if (uVignette.x != 0.0) {
    vec2 e = (o - 0.5) * 2.0;
    vec2 round_ = e * (uOutAspect > 1.0 ? vec2(1.0, 1.0 / uOutAspect) : vec2(uOutAspect, 1.0));
    float rnd = uVignette.z;
    vec2 v = rnd > 0.0 ? mix(e, round_ * 1.2, rnd) : e;
    float n = 2.0 + max(-rnd, 0.0) * 6.0;
    float d = pow(pow(abs(v.x), n) + pow(abs(v.y), n), 1.0 / n);
    float from = 0.25 + uVignette.y * 0.9;
    float amount = smoothstep(from, from + 0.08 + uVignette.w, d);
    if (uVignette.x < 0.0) {
      float bright = smoothstep(0.5, 1.0, lum(c)) * uVignetteHighlights;
      c *= mix(1.0, exp2(uVignette.x * 2.5 * amount), 1.0 - bright);
    } else {
      c = mix(c, vec3(1.0), uVignette.x * 0.85 * amount);
    }
  }

  if (uGrain.x > 0.0) {
    vec2 px = o * uOutPx;
    float cell = max(0.8, uGrain.y * uRenderScale);
    float n1 = noise(px / cell);
    float n2 = noise(px / (cell * 0.5) + 17.0);
    float n = mix(n1, (n1 + n2) * 0.7, uGrain.z);
    vec3 pc = perceptual(c);
    pc += n * uGrain.x * 0.12 * (1.0 - abs(lum(pc) * 2.0 - 1.0) * 0.6);
    c = linear(pc);
  }

  vec3 shown = toSrgb(softClip(c));
  // The chosen mask, tinted over the picture while it is being made.
  if (uOverlay >= 0) shown = mix(shown, uOverlayColour, overlay * 0.55);
  outColor = vec4(shown, 1.0);
}`;

interface Program {
  program: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation | null>;
}

interface Target {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  width: number;
  height: number;
}

function gaussianWeights(sigma: number, taps: number): Float32Array {
  const weights = new Float32Array(taps);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    weights[i] = Math.exp(-(i * i) / (2 * sigma * sigma));
    sum += i === 0 ? weights[i] : 2 * weights[i];
  }
  for (let i = 0; i < taps; i++) weights[i] /= sum;
  return weights;
}

const BLUR_WEIGHTS = gaussianWeights(3.5, 9);

/** Row-major to the column-major order uniformMatrix3fv takes. */
function columns(m: readonly number[]): Float32Array {
  return new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]);
}

function curveKey(recipe: Recipe): string {
  const parts: unknown[] = [];
  for (const [name, value] of Object.entries(recipe.crs)) {
    if (/^(ToneCurvePV2012|Parametric)/.test(name)) parts.push(name, value);
  }
  return JSON.stringify(parts);
}

/** Whether any shown mask reads the neighbours (texture, sharpening, noise). */
function masksNeedNeighbours(masks: readonly Mask[]): boolean {
  return masks.some((mask) => !mask.off && ['texture', 'sharpness', 'noise'].some((key) => (mask.adjust[key as 'texture'] ?? 0) !== 0));
}

/** The overlay's colour, linear-light sRGB of a warm red. */
const OVERLAY_COLOUR: [number, number, number] = [0.92, 0.22, 0.2];

export class PhotoEngine {
  private readonly gl: WebGL2RenderingContext;
  private readonly luma: Program;
  private readonly blur: Program;
  private readonly develop: Program;
  private readonly triangle: WebGLVertexArrayObject;
  private preview: WebGLTexture | null = null;
  private previewSize: Size = { width: 1, height: 1 };
  private original: Size = { width: 1, height: 1 };
  private baseA: Target | null = null;
  private baseB: Target | null = null;
  /** The white balance the base was built for; it is rebuilt when that changes. */
  private baseKey = '';
  private histogramTarget: Target | null = null;
  private curve: WebGLTexture | null = null;
  private curveBaked = '';
  /** A small copy of the photograph, linear RGB, for the colour pickers. */
  private picks: { data: Float32Array; width: number; height: number } | null = null;
  /** The masks' brushes and gradients, one layer a shown mask; see masks-raster.ts. */
  private maskArray: WebGLTexture | null = null;
  private maskLayers = 0;
  private maskLayerSize: Size = { width: 8, height: 8 };
  /** What each layer holds, so it is drawn again only when its shapes change. */
  private maskKeys: string[] = [];
  /** The subject and sky found in this photo so far. */
  private mattes: MatteSet = {};
  readonly maxTextureSize: number;
  lost = false;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new EditorUnsupported();
    this.gl = gl;
    this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    this.luma = this.compile(LUMA);
    this.blur = this.compile(BLUR);
    this.develop = this.compile(DEVELOP);

    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    if (!vao || !buffer) throw new EditorUnsupported();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.triangle = vao;
  }

  private compile(fragment: string): Program {
    const { gl } = this;
    const shader = (type: number, source: string) => {
      const s = gl.createShader(type);
      if (!s) throw new EditorUnsupported();
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error(`Shader failed: ${gl.getShaderInfoLog(s) ?? ''}`);
      }
      return s;
    };
    const program = gl.createProgram();
    if (!program) throw new EditorUnsupported();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragment));
    gl.bindAttribLocation(program, 0, 'aPos');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`Program failed: ${gl.getProgramInfoLog(program) ?? ''}`);
    }
    return { program, uniforms: new Map() };
  }

  private use(p: Program): (name: string) => WebGLUniformLocation | null {
    this.gl.useProgram(p.program);
    return (name) => {
      if (!p.uniforms.has(name)) p.uniforms.set(name, this.gl.getUniformLocation(p.program, name));
      return p.uniforms.get(name) ?? null;
    };
  }

  private texture(width: number, height: number, source?: ImageBitmap, mipmaps = false): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    if (!texture) throw new EditorUnsupported();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (source) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (mipmaps) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    return texture;
  }

  private target(width: number, height: number): Target {
    const { gl } = this;
    const texture = this.texture(width, height);
    const framebuffer = gl.createFramebuffer();
    if (!framebuffer) throw new EditorUnsupported();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { texture, framebuffer, width, height };
  }

  private dropTarget(target: Target | null): void {
    if (!target) return;
    this.gl.deleteFramebuffer(target.framebuffer);
    this.gl.deleteTexture(target.texture);
  }

  /**
   * The photograph to edit: `preview` is drawn while editing; `original` is
   * the full photograph's size, which crops and saved copies are measured in.
   */
  setSource(preview: ImageBitmap, original: Size): void {
    if (this.preview) this.gl.deleteTexture(this.preview);
    this.dropTarget(this.baseA);
    this.dropTarget(this.baseB);
    this.preview = this.texture(preview.width, preview.height, preview, true);
    this.previewSize = { width: preview.width, height: preview.height };
    this.original = { width: original.width, height: original.height };
    const factor = BASE_EDGE / Math.max(preview.width, preview.height);
    const width = Math.max(4, Math.round(preview.width * factor));
    const height = Math.max(4, Math.round(preview.height * factor));
    this.baseA = this.target(width, height);
    this.baseB = this.target(width, height);
    this.baseKey = '';
    this.picks = pickCopy(preview);
    this.maskLayerSize = maskSize(original.width, original.height);
    this.maskKeys = [];
    this.mattes = {};
  }

  /** The subject and sky found in this photo; masks that use them draw again on the next render. */
  setMattes(mattes: MatteSet): void {
    this.mattes = mattes;
  }

  get hasSource(): boolean {
    return this.preview !== null;
  }

  private bind(unit: number, texture: WebGLTexture): void {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
  }

  private pass(target: Target | null, width: number, height: number): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
    gl.viewport(0, 0, width, height);
    gl.bindVertexArray(this.triangle);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private buildBase(gains: [number, number, number]): void {
    const key = gains.map((g) => g.toFixed(5)).join();
    if (key === this.baseKey || !this.preview || !this.baseA || !this.baseB) return;
    const { gl } = this;
    let u = this.use(this.luma);
    this.bind(0, this.preview);
    gl.uniform1i(u('uSrc'), 0);
    gl.uniform3fv(u('uGains'), gains);
    this.pass(this.baseA, this.baseA.width, this.baseA.height);

    u = this.use(this.blur);
    gl.uniform1fv(u('uWeights'), BLUR_WEIGHTS);
    gl.uniform1i(u('uTex'), 0);
    this.bind(0, this.baseA.texture);
    gl.uniform2f(u('uStep'), 1 / this.baseA.width, 0);
    this.pass(this.baseB, this.baseB.width, this.baseB.height);
    this.bind(0, this.baseB.texture);
    gl.uniform2f(u('uStep'), 0, 1 / this.baseA.height);
    this.pass(this.baseA, this.baseA.width, this.baseA.height);
    this.baseKey = key;
  }

  /** The curve table for this recipe, baked again only when the curve changed. */
  private curveTexture(recipe: Recipe): WebGLTexture {
    const { gl } = this;
    const key = curveKey(recipe);
    if (this.curve && key === this.curveBaked) return this.curve;
    if (!this.curve) {
      const texture = gl.createTexture();
      if (!texture) throw new EditorUnsupported();
      this.curve = texture;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.curve);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, CURVE_SIZE, 1, 0, gl.RGBA, gl.FLOAT, bakeCurves(recipe.crs));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    this.curveBaked = key;
    return this.curve;
  }

  /**
   * The masks' layers, drawn for the masks that show, with the shader's
   * numbers for them. A layer is drawn again only when its shapes change.
   */
  private prepareMasks(masks: readonly Mask[]): MaskUniforms {
    const { gl } = this;
    const uniforms = maskUniforms(masks);
    const needed = Math.max(1, uniforms.count);
    if (!this.maskArray || needed > this.maskLayers) {
      if (this.maskArray) gl.deleteTexture(this.maskArray);
      const texture = gl.createTexture();
      if (!texture) throw new EditorUnsupported();
      this.maskArray = texture;
      this.maskLayers = Math.max(needed, Math.min(MAX_MASKS, this.maskLayers * 2 || 1));
      this.maskKeys = [];
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
      const { width, height } = this.maskLayerSize;
      gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, width, height, this.maskLayers, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.maskArray);
    uniforms.slots.forEach((index, slot) => {
      const mask = masks[index];
      if (uniforms.detail[slot * 4 + 2] + uniforms.detail[slot * 4 + 3] === 0) return;
      const { width, height } = this.maskLayerSize;
      const key = `${width}x${height}:${shapeKey(mask, this.mattes)}`;
      if (this.maskKeys[slot] === key) return;
      const { layer } = drawShapes(mask, width, height, this.mattes);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, slot, width, height, 1, gl.RGBA, gl.UNSIGNED_BYTE, layer);
      this.maskKeys[slot] = key;
    });
    return uniforms;
  }

  private setDevelop(
    recipe: Recipe,
    geometry: Geometry,
    source: { texture: WebGLTexture; width: number; height: number; mipmaps: boolean },
    before: boolean,
    background: [number, number, number],
    /** The whole finished picture's size in pixels, as this render draws it. */
    render: Size,
    /** Which of recipe.masks to tint over the picture; -1 for none. */
    overlay = -1,
  ): (name: string) => WebGLUniformLocation | null {
    const { gl } = this;
    const gains = whiteBalanceGains(recipe.temp, recipe.tint);
    this.buildBase(gains);
    const curve = curvesInUse(recipe.crs) ? this.curveTexture(recipe) : null;
    const masks = this.prepareMasks(recipe.masks);
    const u = this.use(this.develop);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.maskArray);
    gl.uniform1i(u('uMasks'), 3);
    gl.uniform1i(u('uMaskCount'), masks.count);
    gl.uniform4fv(u('uMaskInfo'), masks.info);
    gl.uniform4fv(u('uMaskLight'), masks.light);
    gl.uniform4fv(u('uMaskLight2'), masks.light2);
    gl.uniform4fv(u('uMaskLook'), masks.look);
    gl.uniform4fv(u('uMaskDetail'), masks.detail);
    gl.uniform4fv(u('uMaskBright'), masks.brightness);
    gl.uniform4fv(u('uMaskColour'), masks.colour);
    gl.uniform3fv(u('uMaskSamples'), masks.samples);
    gl.uniform1i(u('uOverlay'), overlay >= 0 ? masks.slots.indexOf(overlay) : -1);
    gl.uniform3fv(u('uOverlayColour'), OVERLAY_COLOUR);
    this.bind(0, source.texture);
    this.bind(1, this.baseA!.texture);
    this.bind(2, curve ?? this.baseA!.texture);
    gl.uniform1i(u('uSrc'), 0);
    gl.uniform1i(u('uBase'), 1);
    gl.uniform1i(u('uCurve'), 2);

    const mapping = sourceMapping(geometry, warpFrom(recipe.crs), this.original.width, this.original.height);
    gl.uniformMatrix3fv(u('uOutToCentred'), false, mat3ToGl(mapping.outToCentred));
    gl.uniformMatrix3fv(u('uCentredToSource'), false, mat3ToGl(mapping.centredToSource));
    gl.uniform2fv(u('uHalf'), mapping.half);
    gl.uniform1f(u('uBarrel'), mapping.barrel);
    gl.uniform4f(u('uTile'), 0, 0, 1, 1);
    gl.uniform3fv(u('uGains'), gains);
    gl.uniform3fv(u('uBackground'), background);
    gl.uniform1f(u('uExposure'), recipe.exposure);
    gl.uniform1f(u('uContrast'), recipe.contrast / 100);
    gl.uniform1f(u('uHighlights'), recipe.highlights / 100);
    gl.uniform1f(u('uShadows'), recipe.shadows / 100);
    gl.uniform1f(u('uWhites'), recipe.whites / 100);
    gl.uniform1f(u('uBlacks'), recipe.blacks / 100);
    gl.uniform1f(u('uVibrance'), recipe.vibrance / 100);
    gl.uniform1f(u('uSaturation'), recipe.saturation / 100);
    gl.uniform1f(u('uMono'), recipe.mono ? 1 : 0);
    gl.uniform1f(u('uBypass'), before ? 1 : 0);

    const effects = effectsFrom(recipe.crs);
    gl.uniform2f(u('uTexel'), 1 / source.width, 1 / source.height);
    gl.uniform1f(u('uSrcScale'), source.width / this.original.width);
    gl.uniform1f(u('uMaxLod'), source.mipmaps ? Math.floor(Math.log2(Math.max(source.width, source.height))) : 0);
    gl.uniform4fv(u('uSharpen'), effects.sharpen);
    gl.uniform3fv(u('uNoise'), effects.noise);
    gl.uniform3fv(u('uColourNoise'), effects.colourNoise);
    gl.uniform1f(u('uTexture'), effects.texture);
    gl.uniform3fv(u('uFringe'), effects.fringe);
    gl.uniform4fv(u('uFringeHues'), effects.fringeHues);

    const calibration = calibrationMatrix(recipe.crs);
    gl.uniformMatrix3fv(u('uCalibration'), false, columns(calibration));
    gl.uniform1f(u('uShadowTint'), effects.shadowTint);
    gl.uniform2fv(u('uLensVignette'), effects.lensVignette);
    gl.uniform1f(u('uDehaze'), effects.dehaze);
    gl.uniform1f(u('uClarity'), effects.clarity);
    gl.uniform1f(u('uCurveOn'), curve ? 1 : 0);
    const mixer = mixerFrom(recipe.crs);
    gl.uniform1fv(u('uMixHue'), mixer.hue);
    gl.uniform1fv(u('uMixSat'), mixer.saturation);
    gl.uniform1fv(u('uMixLum'), mixer.luminance);
    gl.uniform1fv(u('uGrey'), mixer.grey);
    gl.uniform1f(u('uMixOn'), mixer.inUse ? 1 : 0);
    const grading = gradingFrom(recipe.crs);
    gl.uniform3fv(u('uGrade'), grading.zones);
    gl.uniform3f(u('uGradeShape'), grading.blending, grading.balance, grading.inUse ? 1 : 0);
    gl.uniform4fv(u('uVignette'), effects.vignette);
    gl.uniform1f(u('uVignetteHighlights'), effects.vignetteHighlights);
    const size = outputSize(geometry, this.original.width, this.original.height);
    gl.uniform1f(u('uOutAspect'), size.width / size.height);
    gl.uniform3fv(u('uGrain'), effects.grain);
    gl.uniform2f(u('uOutPx'), render.width, render.height);
    gl.uniform1f(u('uRenderScale'), render.width / size.width);
    return u;
  }

  private previewSource(): { texture: WebGLTexture; width: number; height: number; mipmaps: boolean } {
    return { texture: this.preview!, ...this.previewSize, mipmaps: true };
  }

  /**
   * Draws into the canvas at its own pixel size. `geometry` defaults to the
   * recipe's; the crop tool passes the whole frame instead. With `split`
   * (0–1), the part left of that line is drawn as it was before editing.
   */
  draw(
    recipe: Recipe,
    { before = false, geometry = recipe, background = [0.1, 0.1, 0.1], split, overlay = -1 }: {
      before?: boolean;
      geometry?: Geometry;
      background?: [number, number, number];
      split?: number;
      /** Which of recipe.masks to tint red, as the Masks tool's overlay shows it. */
      overlay?: number;
    } = {},
  ): void {
    if (!this.preview || this.lost) return;
    const { gl } = this;
    const { width, height } = this.canvas;
    this.setDevelop(recipe, geometry, this.previewSource(), before, background, { width, height }, overlay);
    this.pass(null, width, height);
    if (split === undefined || before || split <= 0) return;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, Math.round(width * Math.min(1, split)), height);
    this.setDevelop(recipe, geometry, this.previewSource(), true, background, { width, height });
    this.pass(null, width, height);
    gl.disable(gl.SCISSOR_TEST);
  }

  /** Counts the result's pixels, on a small copy. */
  histogram(recipe: Recipe, before = false): Histogram | null {
    if (!this.preview || this.lost) return null;
    const { gl } = this;
    const size = outputSize(recipe, this.original.width, this.original.height);
    const factor = HISTOGRAM_EDGE / Math.max(size.width, size.height);
    const width = Math.max(1, Math.round(size.width * factor));
    const height = Math.max(1, Math.round(size.height * factor));
    if (!this.histogramTarget || this.histogramTarget.width !== width || this.histogramTarget.height !== height) {
      this.dropTarget(this.histogramTarget);
      this.histogramTarget = this.target(width, height);
    }
    this.setDevelop(recipe, recipe, this.previewSource(), before, [0, 0, 0], { width, height });
    this.pass(this.histogramTarget, width, height);
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return countPixels(pixels);
  }

  /**
   * The photograph's own colour (linear RGB, before any edit) under a point
   * of the picture as drawn with `geometry`, averaged over a small patch.
   * Null off the picture. For the white balance and colour pickers.
   */
  sourceColour(recipe: Recipe, geometry: Geometry, u: number, v: number): [number, number, number] | null {
    const picks = this.picks;
    if (!picks) return null;
    const mapping = sourceMapping(geometry, warpFrom(recipe.crs), this.original.width, this.original.height);
    const [x, y] = sourcePoint(mapping, u, v);
    if (!(x >= 0 && y >= 0 && x <= 1 && y <= 1)) return null;
    const cx = Math.min(picks.width - 1, Math.floor(x * picks.width));
    const cy = Math.min(picks.height - 1, Math.floor(y * picks.height));
    const sum: [number, number, number] = [0, 0, 0];
    let count = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const px = cx + dx;
        const py = cy + dy;
        if (px < 0 || py < 0 || px >= picks.width || py >= picks.height) continue;
        const i = (py * picks.width + px) * 3;
        sum[0] += picks.data[i];
        sum[1] += picks.data[i + 1];
        sum[2] += picks.data[i + 2];
        count++;
      }
    }
    return count ? [sum[0] / count, sum[1] / count, sum[2] / count] : null;
  }

  /**
   * The finished picture at full size (or scaled so its long edge is
   * `longEdge`), drawn from `full` — the whole original, decoded.
   */
  renderFull(full: ImageBitmap, recipe: Recipe, longEdge?: number): ImageData {
    if (!this.preview || this.lost) throw new Error('The editor lost its graphics. Close it and open the photo again.');
    const { gl } = this;
    const size = outputSize(recipe, this.original.width, this.original.height);
    const factor = longEdge ? Math.min(1, longEdge / Math.max(size.width, size.height)) : 1;
    const width = Math.max(1, Math.round(size.width * factor));
    const height = Math.max(1, Math.round(size.height * factor));
    // A copy much smaller than the original reads a smaller level of it, or
    // fine detail breaks into jagged noise; detail settings read the smaller
    // levels too.
    const sourceScale = (factor * full.width) / this.original.width;
    const mipmaps = sourceScale < 0.8 || needsNeighbours(effectsFrom(recipe.crs)) || masksNeedNeighbours(recipe.masks);
    const texture = this.texture(full.width, full.height, full, mipmaps);
    const tile = Math.min(EXPORT_TILE, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number);
    const target = this.target(tile, tile);
    const out = new ImageData(width, height);
    const buffer = new Uint8Array(tile * tile * 4);
    try {
      const u = this.setDevelop(recipe, recipe, { texture, width: full.width, height: full.height, mipmaps }, false, [0, 0, 0], { width, height });
      for (let y0 = 0; y0 < height; y0 += tile) {
        for (let x0 = 0; x0 < width; x0 += tile) {
          const tw = Math.min(tile, width - x0);
          const th = Math.min(tile, height - y0);
          gl.uniform4f(u('uTile'), x0 / width, y0 / height, tw / width, th / height);
          this.pass(target, tw, th);
          gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, buffer);
          // readPixels starts at the bottom row.
          for (let row = 0; row < th; row++) {
            const from = (th - 1 - row) * tw * 4;
            out.data.set(buffer.subarray(from, from + tw * 4), ((y0 + row) * width + x0) * 4);
          }
        }
      }
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.dropTarget(target);
      gl.deleteTexture(texture);
    }
    return out;
  }

  dispose(): void {
    const { gl } = this;
    if (this.preview) gl.deleteTexture(this.preview);
    if (this.curve) gl.deleteTexture(this.curve);
    if (this.maskArray) gl.deleteTexture(this.maskArray);
    this.dropTarget(this.baseA);
    this.dropTarget(this.baseB);
    this.dropTarget(this.histogramTarget);
    for (const { program } of [this.luma, this.blur, this.develop]) gl.deleteProgram(program);
    this.preview = null;
    this.curve = null;
    this.maskArray = null;
    this.maskKeys = [];
    this.picks = null;
    // Not loseContext(): React mounts twice in development, and the second
    // engine gets the same canvas, whose context would then be dead. The
    // browser frees the context with the canvas.
  }
}

/** A small linear-RGB copy of the photograph, read on the CPU by the pickers. */
function pickCopy(bitmap: ImageBitmap): { data: Float32Array; width: number; height: number } | null {
  const factor = Math.min(1, PICK_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * factor));
  const height = Math.max(1, Math.round(bitmap.height * factor));
  const canvas =
    typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!context) return null;
  context.drawImage(bitmap, 0, 0, width, height);
  const rgba = context.getImageData(0, 0, width, height).data;
  const data = new Float32Array(width * height * 3);
  const linear = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    data[j] = linear(rgba[i]);
    data[j + 1] = linear(rgba[i + 1]);
    data[j + 2] = linear(rgba[i + 2]);
  }
  return { data, width, height };
}

export function countPixels(rgba: Uint8Array): Histogram {
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const luma = new Uint32Array(256);
  let dark = 0;
  let bright = 0;
  const pixels = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) {
    const red = rgba[i];
    const green = rgba[i + 1];
    const blue = rgba[i + 2];
    r[red]++;
    g[green]++;
    b[blue]++;
    luma[Math.round(0.2126 * red + 0.7152 * green + 0.0722 * blue)]++;
    if (red === 0 && green === 0 && blue === 0) dark++;
    if (red === 255 || green === 255 || blue === 255) bright++;
  }
  return {
    r,
    g,
    b,
    luma,
    clippedShadows: pixels ? dark / pixels : 0,
    clippedHighlights: pixels ? bright / pixels : 0,
  };
}
