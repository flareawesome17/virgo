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
export { countPixels, type Histogram };
import { type Geometry, mat3ToGl, outputSize, sourceMapping, sourcePoint, warpFrom } from './geometry';
import {
  MASK_TABLE_FLAGS,
  MASK_TABLE_HEIGHT,
  MASK_TABLE_ROWS,
  MASK_TABLE_WIDTH,
  MAX_MASKS,
  MAX_SAMPLES,
  maskTable,
  maskUniforms,
  type Mask,
  type MaskUniforms,
} from './masks';
import { drawShapes, maskSize, shapeKey, type Guide, type MatteSet } from './masks-raster';
import { countPixels, type Histogram } from './histogram';
import { lensWarp, type LensProfile, type LensWarp } from './lens';
import { FIT_TONE, fitUsable, type CameraFit } from './camera-match';
import { LOOK_TABLE, lookAmount, lookById, lookFor, lookTable, lookTone, type LookId, type LookSpec } from './looks';
import { RAW_LIFT_EV } from './raw';
import type { Recipe } from './recipe';
import { USER_LUT, type BakedProfile } from './user-profiles';
import type { DeepPixels } from './source';
import { MAX_SPOT_POINTS, spotPoints, spotsKey, type Pixels, type Spot } from './spots';

/** Long edge of the brightness base. */
const BASE_EDGE = 160;
/** Long edge of the copy the histogram is counted on. */
const HISTOGRAM_EDGE = 256;
/** Long edge of the copy kept on the CPU, for the colour pickers. */
const PICK_EDGE = 384;
/** Largest square drawn at once when saving. */
const EXPORT_TILE = 2048;
/** Long side of the heal field (see FIELD). */
const FIELD_EDGE = 256;
/** Largest square of a spot drawn at once. */
const PATCH_EDGE = 1024;
/** Find dust compares each pixel with the photograph blurred over this much of its long side. */
const DUST_REACH = 0.004;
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

// Passes drawn into a texture place their pixels by gl_FragCoord, not vUv:
// vUv runs top-down for the canvas, which would store the texture upside
// down against the photograph's own coordinates.
const LUMA = `${COMMON}
uniform sampler2D uSrc;
uniform vec3 uGains;
uniform vec2 uOutPx;
void main() {
  vec3 c = toLinear(texture(uSrc, gl_FragCoord.xy / uOutPx).rgb) * uGains;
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
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(uTex, 0));
  vec4 t = texture(uTex, uv);
  float v = unpack(t) * uWeights[0];
  float d = t.b * uWeights[0];
  for (int i = 1; i < 9; i++) {
    vec2 o = uStep * float(i);
    vec4 a = texture(uTex, uv + o);
    vec4 b = texture(uTex, uv - o);
    v += (unpack(a) + unpack(b)) * uWeights[i];
    d += (a.b + b.b) * uWeights[i];
  }
  outColor = vec4(pack(v).rg, d, 1.0);
}`;

const DEVELOP = `${COMMON}
uniform sampler2D uSrc;
uniform sampler2D uBase;
uniform sampler2D uCurve;
// The profile (looks.ts): its tone curve (x: 0 off, 1 a look's S, 2 a fitted
// camera's table; then p, g, w), its colour table and that table's size, and
// how strongly both are applied with which table it is (1 a look's, 2 a
// fitted camera's; camera-match.ts).
uniform mediump sampler3D uLookTable;
uniform vec3 uLookDims;
uniform vec4 uLookTone;
uniform vec2 uLook;
uniform float uToneTable[${FIT_TONE.knots}];
uniform vec4 uToneSpan;
// A profile someone brought (user-profiles.ts): perceptual colour in and out,
// after the profile above, and how strongly (0 is not at all).
uniform mediump sampler3D uUserLut;
uniform float uUserAmount;
uniform mat3 uOutToCentred;
uniform mat3 uCentredToSource;
uniform vec2 uHalf;
uniform float uBarrel;
uniform vec4 uLensMain;
uniform vec4 uLensPoly;
uniform vec3 uLensRed;
uniform vec3 uLensBlue;
uniform vec4 uLensVig;
uniform vec4 uTile;
uniform vec3 uGains;
uniform vec3 uBackground;
uniform float uExposure;
uniform float uBrightness;
uniform float uContrast;
uniform float uHighlights;
uniform float uShadows;
uniform float uWhites;
uniform float uBlacks;
uniform float uVibrance;
uniform float uSaturation;
uniform float uMono;
uniform float uBypass;
uniform vec3 uDust;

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
uniform vec4 uMaskTone[${MAX_MASKS}];
uniform vec4 uMaskLook[${MAX_MASKS}];
uniform vec4 uMaskDetail[${MAX_MASKS}];
uniform vec4 uMaskBright[${MAX_MASKS}];
uniform vec4 uMaskColour[${MAX_MASKS}];
uniform vec3 uMaskSamples[${MAX_MASKS * MAX_SAMPLES}];
uniform vec4 uMaskGrade0[${MAX_MASKS}];
uniform vec4 uMaskGrade1[${MAX_MASKS}];
uniform vec4 uMaskGrade2[${MAX_MASKS}];
uniform float uMaskGradeOn;
// Each mask's own curve and mixer (masks.ts maskTable), and whether any mask has one.
uniform sampler2D uMaskTable;
uniform float uMaskTableOn;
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

/** A mask wheel's push, from its red and green (masks.ts gradePush): blue is what leaves it without brightness. */
vec3 pushOf(vec2 rg) { return vec3(rg, -(0.2126 * rg.x + 0.7152 * rg.y) / 0.0722); }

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

/** log2 of a luminance after the profile's tone curve, Amount weighed in stops. */
float lookLog(float logY) {
  if (uLookTone.x > 1.5) {
    // A fitted camera's curve: log₂ in, log₂ out, straight on past its ends.
    const float K = ${FIT_TONE.knots.toFixed(1)};
    float t = (logY - uToneSpan.x) / (uToneSpan.y - uToneSpan.x) * (K - 1.0);
    float out_;
    if (t <= 0.0) out_ = uToneTable[0] + (logY - uToneSpan.x) * uToneSpan.z;
    else if (t >= K - 1.0) out_ = uToneTable[${FIT_TONE.knots - 1}] + (logY - uToneSpan.y) * uToneSpan.w;
    else {
      int i = min(int(floor(t)), ${FIT_TONE.knots - 2});
      out_ = mix(uToneTable[i], uToneTable[i + 1], t - float(i));
    }
    return logY + uLook.x * (out_ - logY);
  }
  float yp = pow(exp2(logY), uLookTone.y);
  float toned = uLookTone.w * yp / (yp + uLookTone.z);
  return logY + uLook.x * (log2(max(toned, 1e-9)) - logY);
}

/** The profile's colour table: each colour's hue turned, saturation and value scaled. */
vec3 lookColour(vec3 c) {
  vec3 pc = perceptual(c);
  float v = max(pc.r, max(pc.g, pc.b));
  if (v < 1e-5) return c;
  vec3 n = uLookDims;
  vec3 at = vec3(
    hueOf(pc) / 360.0 + 0.5 / n.x,
    (clamp(satOf(pc), 0.0, 1.0) * (n.y - 1.0) + 0.5) / n.y,
    (clamp(v, 0.0, 1.0) * (n.z - 1.0) + 0.5) / n.z
  );
  vec3 e = texture(uLookTable, at).rgb;
  if (uLook.y > 1.5) {
    // A fitted camera's: the grey part times a gain, the chroma times a
    // complex gain (turned and scaled at once), as camera-match.ts fits it.
    float cr = 1.0 + (e.x - 1.0) * uLook.x;
    float ci = e.y * uLook.x;
    float m = 1.0 + (e.z - 1.0) * uLook.x;
    float grey = (pc.r + pc.g + pc.b) / 3.0;
    vec3 chroma = pc - grey;
    return linear(m * grey + cr * chroma + ci * cross(vec3(0.57735027), chroma));
  }
  pc = turnHue(pc, radians(e.x * uLook.x));
  float g = lum(pc);
  pc = g + (pc - g) * max(1.0 + (e.y - 1.0) * uLook.x, 0.0);
  pc *= max(1.0 + (e.z - 1.0) * uLook.x, 0.0);
  return linear(pc);
}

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

// Brightness: a bend through the middle that holds 0 and 1, so the midtones
// lift or sink and pure black and white stay put. +1 takes middle grey from
// 0.5 to about 0.66 on this perceptual scale; above white is left alone.
float brightnessCurve(float x, float b) {
  if (x >= 1.0 || b == 0.0) return x;
  return pow(x, exp2(-b * 0.75));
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

/** A mask slot's own curve at x for one channel: its high and low bytes (masks.ts maskTable). */
float maskCurveAt(int slot, float x, int channel) {
  float u = clamp(x, 0.0, 1.0) * ${((MASK_TABLE_WIDTH - 1) / MASK_TABLE_WIDTH).toFixed(6)} + ${(0.5 / MASK_TABLE_WIDTH).toFixed(6)};
  float row = float(slot * ${MASK_TABLE_ROWS});
  float hi = texture(uMaskTable, vec2(u, (row + 0.5) / ${MASK_TABLE_HEIGHT}.0))[channel];
  float lo = texture(uMaskTable, vec2(u, (row + 1.5) / ${MASK_TABLE_HEIGHT}.0))[channel];
  return hi + lo / 255.0 + max(x - 1.0, 0.0);
}

/** A mask slot's switches: x its curve, y its mixer. */
vec2 maskTableOn(int slot) {
  return texelFetch(uMaskTable, ivec2(${MASK_TABLE_FLAGS}, slot * ${MASK_TABLE_ROWS} + 2), 0).rg;
}

/** A mask slot's mixer for one colour band: hue, saturation, luminance, -1 to 1. */
vec3 maskMixer(int slot, int band) {
  return texelFetch(uMaskTable, ivec2(band, slot * ${MASK_TABLE_ROWS} + 2), 0).rgb * 2.55 - 1.0;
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
  // The lens profile (lens.ts): distortion for green, red and blue each a
  // little nearer or further for the lateral colour.
  vec2 pg = p;
  vec2 pr = p;
  vec2 pb = p;
  bool lens = uLensMain.x > 0.0;
  if (lens) {
    vec2 pk = p * uLensMain.x;
    float r = length(pk) * uLensMain.y;
    pg = pk * (uLensPoly.x + r * (uLensPoly.y + r * (uLensPoly.z + r * (uLensPoly.w + r * uLensMain.z))));
    float rd = length(pg) * uLensMain.y;
    pr = pg * (uLensRed.x + rd * (uLensRed.y + rd * uLensRed.z));
    pb = pg * (uLensBlue.x + rd * (uLensBlue.y + rd * uLensBlue.z));
  }
  vec2 s = (uCentredToSource * vec3(pg, 1.0)).xy;
  if (q.z <= 0.0 || s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) {
    outColor = vec4(uBackground, 1.0);
    return;
  }
  vec3 src = texture(uSrc, s).rgb;
  if (lens) {
    src.r = texture(uSrc, (uCentredToSource * vec3(pr, 1.0)).xy).r;
    src.b = texture(uSrc, (uCentredToSource * vec3(pb, 1.0)).xy).b;
  }
  if (uDust.x > 0.5) {
    // Find dust: what stands out from its neighbourhood, white on black.
    float e = abs(plum(toLinear(src)) - plum(srcLod(s, uDust.z)));
    outColor = vec4(vec3(clamp(e * uDust.y, 0.0, 1.0)), 1.0);
    return;
  }
  if (uBypass > 0.5) {
    outColor = vec4(src, 1.0);
    return;
  }

  // What the masks add here, each weighed by how much of the pixel it covers.
  vec4 mLight = vec4(0.0);
  vec4 mLight2 = vec4(0.0);
  float mBrightness = 0.0;
  vec4 mLook = vec4(0.0);
  vec2 mDetail = vec2(0.0);
  // How much any mask turns hue here; only whether it is more than nothing counts.
  float hueTurn = 0.0;
  // Each mask's weight here, for its grading wheels further on.
  float mWeight[${MAX_MASKS}];
  float overlay = 0.0;
  for (int i = 0; i < ${MAX_MASKS}; i++) {
    if (i >= uMaskCount) break;
    float cover = maskCover(i, s, src);
    float w = cover * uMaskInfo[i].x;
    mWeight[i] = w;
    hueTurn += w * abs(uMaskInfo[i].w);
    mLight += w * uMaskLight[i];
    mLight2 += w * uMaskLight2[i];
    mBrightness += w * uMaskTone[i].x;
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
  if (uLensMain.w != 0.0) {
    float r2 = dot(pg, pg) * uLensVig.x * uLensVig.x;
    float v = clamp(1.0 + r2 * (uLensVig.y + r2 * (uLensVig.z + r2 * uLensVig.w)), 0.05, 10.0);
    c *= pow(v, -uLensMain.w);
  }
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

  // The profile: the look the photo starts from, under every Light slider but
  // Exposure, as a camera's own curve is.
  if (uLookTone.x > 0.5) {
    float l0 = log2(max(lum(c), 1e-6));
    c *= exp2(lookLog(l0) - l0);
  }
  if (uLook.y > 0.5) c = lookColour(c);
  if (uUserAmount > 0.0) {
    vec3 pc = perceptual(clamp(c, 0.0, 1.0));
    vec3 drawn = texture(uUserLut, pc * ${((USER_LUT - 1) / USER_LUT).toFixed(6)} + ${(0.5 / USER_LUT).toFixed(6)}).rgb;
    c = linear(max(mix(pc, drawn, uUserAmount), 0.0));
  }

  float L = max(lum(c), 1e-6);
  float logL = log2(L);
  float base = unpack(baseTex) * ${LOG_SPAN.toFixed(1)} + (${LOG_FLOOR.toFixed(1)}) + exposure;
  // The neighbourhood through the same curve, so Clarity and the zones see what the pixel does.
  if (uLookTone.x > 0.5) base = lookLog(base);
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
  x = brightnessCurve(max(x, 0.0), uBrightness + mBrightness);
  x = contrastCurve(max(x, 0.0), contrast);
  c *= pow(x, 2.2) / L;

  if (uShadowTint != 0.0) {
    c.g *= exp2(-uShadowTint * 0.3 * (1.0 - smoothstep(0.0, 0.35, plum(c))));
  }

  if (uCurveOn > 0.5) {
    vec3 pc = perceptual(c);
    c = linear(vec3(curveAt(pc.r, 0), curveAt(pc.g, 1), curveAt(pc.b, 2)));
  }

  // Each mask's own curve, after the photo's, faded in by how much of the pixel it covers.
  if (uMaskTableOn > 0.5) {
    vec3 pc = perceptual(c);
    for (int i = 0; i < ${MAX_MASKS}; i++) {
      if (i >= uMaskCount) break;
      if (mWeight[i] <= 0.0 || maskTableOn(i).x < 0.5) continue;
      vec3 bent = vec3(maskCurveAt(i, pc.r, 0), maskCurveAt(i, pc.g, 1), maskCurveAt(i, pc.b, 2));
      pc = mix(pc, bent, mWeight[i]);
    }
    c = linear(pc);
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

  // Each mask's own mixer, after the photo's, the same arithmetic faded in by its cover.
  if (uMaskTableOn > 0.5 && uMono < 0.5) {
    vec3 pc = perceptual(c);
    float sat = satOf(pc);
    int a; int b; float t;
    bands(hueOf(pc), a, b, t);
    float coloured = smoothstep(0.02, 0.2, sat);
    for (int i = 0; i < ${MAX_MASKS}; i++) {
      if (i >= uMaskCount) break;
      if (mWeight[i] <= 0.0 || maskTableOn(i).y < 0.5) continue;
      vec3 m = mix(maskMixer(i, a), maskMixer(i, b), t);
      vec3 q = turnHue(pc, m.x * 0.5236 * coloured);
      float g = lum(q);
      q = g + (q - g) * max(1.0 + m.y * coloured, 0.0);
      q *= exp2(m.z * 0.9 * sat);
      pc = mix(pc, q, mWeight[i]);
    }
    c = linear(pc);
  }

  // Each mask's Hue: the colour turned all the way, faded in by how much of
  // the pixel the mask covers, so a soft edge fades rather than passing
  // through the colours between.
  if (hueTurn > 0.0) {
    vec3 hp = perceptual(c);
    for (int i = 0; i < ${MAX_MASKS}; i++) {
      if (i >= uMaskCount) break;
      float turnBy = uMaskInfo[i].w;
      if (turnBy != 0.0 && mWeight[i] > 0.0) hp = mix(hp, turnHue(hp, turnBy), mWeight[i]);
    }
    c = linear(hp);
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

  // Each mask's own wheels, over the photo's, by its own Blending and Balance
  // (masks.ts maskGrade packs them: shadows, midtones, highlights, overall).
  if (uMaskGradeOn > 0.5) {
    vec3 pc = perceptual(c);
    float y = clamp(lum(pc), 0.0, 1.0);
    vec3 push = vec3(0.0);
    float lift = 1.0;
    for (int i = 0; i < ${MAX_MASKS}; i++) {
      if (i >= uMaskCount) break;
      float shape = uMaskColour[i].w;
      float w = mWeight[i];
      if (shape < 0.0 || w <= 0.0) continue;
      float balance = fract(shape) / 0.98 * 2.0 - 1.0;
      float split = 0.5 - balance * 0.25;
      float spread = 0.2 + floor(shape) / 100.0 * 0.45;
      float sw = 1.0 - smoothstep(0.0, split + spread * 0.5, y);
      float hw = smoothstep(split - spread * 0.5, 1.0, y);
      float mw = clamp(1.0 - sw - hw, 0.0, 1.0);
      vec4 g0 = uMaskGrade0[i];
      vec4 g1 = uMaskGrade1[i];
      vec4 g2 = uMaskGrade2[i];
      push += w * (sw * pushOf(g0.xy) + mw * pushOf(vec2(g0.w, g1.x)) + hw * pushOf(g1.zw) + pushOf(g2.yz));
      lift *= 1.0 + w * (sw * g0.z + mw * g1.y + hw * g2.x + g2.w);
    }
    c = linear((pc + push) * lift);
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

/** A spot's shape (spots.ts): distance to its dot or stroke, in pixels of uPx. */
const SPOT_SHAPE = `
uniform vec2 uPoints[${MAX_SPOT_POINTS}];
uniform int uCount;
uniform vec2 uPx;
uniform float uRadius;
uniform float uFeather;
float spotDistance(vec2 uv) {
  vec2 p = uv * uPx;
  vec2 a = uPoints[0] * uPx;
  float d = length(p - a);
  for (int i = 1; i < ${MAX_SPOT_POINTS}; i++) {
    if (i >= uCount) break;
    vec2 b = uPoints[i] * uPx;
    vec2 ab = b - a;
    float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
    d = min(d, length(p - a - ab * t));
    a = b;
  }
  return d;
}
float spotAlpha(vec2 uv) {
  return 1.0 - smoothstep(uRadius * (1.0 - max(uFeather, 0.04)), uRadius, spotDistance(uv));
}
`;

/**
 * Heal, step 1: what the spot's surroundings need added to the source's to
 * match, around (not inside) the spot, at most FIELD_EDGE on a side. Its
 * mipmaps then spread that inward (a push-pull fill), so the patch takes the
 * colour of the ring round it.
 */
const FIELD = `${COMMON}
uniform sampler2D uCur;
uniform vec4 uBox;
uniform vec2 uFieldPx;
uniform vec2 uOffset;
uniform float uEncode;
${SPOT_SHAPE}
vec3 soft(vec2 uv, vec2 h) {
  return 0.25 * (textureLod(uCur, uv + vec2(h.x, h.y), 0.0).rgb + textureLod(uCur, uv + vec2(-h.x, h.y), 0.0).rgb
    + textureLod(uCur, uv + vec2(h.x, -h.y), 0.0).rgb + textureLod(uCur, uv - h, 0.0).rgb);
}
void main() {
  vec2 uv = uBox.xy + gl_FragCoord.xy / uFieldPx * uBox.zw;
  vec2 src = uv + uOffset;
  bool outside = spotDistance(uv) >= uRadius && all(greaterThanEqual(src, vec2(0.0))) && all(lessThanEqual(src, vec2(1.0)))
    && all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)));
  if (!outside) {
    outColor = vec4(0.0);
    return;
  }
  vec2 h = uBox.zw / uFieldPx * 0.25;
  vec3 d = soft(uv, h) - soft(src, h);
  outColor = uEncode > 0.5 ? vec4(clamp(d * 0.5 + 0.5, 0.0, 1.0), 1.0) : vec4(d, 1.0);
}`;

/** Heal or clone, step 2: the spot's pixels, drawn into a patch the size of its box. */
const PATCH = `${COMMON}
uniform sampler2D uCur;
uniform sampler2D uField;
uniform vec2 uOrigin;
uniform vec2 uOffset;
uniform vec4 uBox;
uniform vec2 uFieldScale;
uniform float uLod;
uniform float uHeal;
uniform float uOpacity;
uniform float uEncode;
uniform float uTop;
${SPOT_SHAPE}
void main() {
  vec2 uv = (uOrigin + gl_FragCoord.xy) / uPx;
  vec3 cur = textureLod(uCur, uv, 0.0).rgb;
  float a = spotAlpha(uv) * uOpacity;
  if (a <= 0.0) {
    outColor = vec4(cur, 1.0);
    return;
  }
  vec3 src = textureLod(uCur, uv + uOffset, 0.0).rgb;
  if (uHeal > 0.5) {
    vec2 f = (uv - uBox.xy) / uBox.zw * uFieldScale;
    vec4 acc = vec4(0.0);
    for (int i = 0; i < 4; i++) acc += textureLod(uField, f, uLod + float(i));
    vec3 d = acc.a > 1e-5 ? acc.rgb / acc.a : vec3(uEncode > 0.5 ? 0.5 : 0.0);
    if (uEncode > 0.5) d = d * 2.0 - 1.0;
    src = clamp(src + d, 0.0, uTop);
  }
  outColor = vec4(mix(cur, src, a), 1.0);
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

/** [x, y, width, height] cut to 0–right and 0–top, as gl.scissor takes it. */
function clipBox(x: number, y: number, width: number, height: number, right: number, top: number): [number, number, number, number] {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(right, Math.ceil(x + width));
  const y1 = Math.min(top, Math.ceil(y + height));
  return [x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0)];
}

export class PhotoEngine {
  private readonly gl: WebGL2RenderingContext;
  private readonly luma: Program;
  private readonly blur: Program;
  private readonly develop: Program;
  private readonly fieldProgram: Program;
  private readonly patchProgram: Program;
  private readonly triangle: WebGLVertexArrayObject;
  private preview: WebGLTexture | null = null;
  private previewSize: Size = { width: 1, height: 1 };
  private original: Size = { width: 1, height: 1 };
  private baseA: Target | null = null;
  private baseB: Target | null = null;
  /** The white balance the base was built for; it is rebuilt when that changes. */
  private baseKey = '';
  /** The preview with the recipe's spots applied (see retouch), and which spots. */
  private retouched: Target | null = null;
  private retouchKey = '';
  private field: Target | null = null;
  /** The heal field is 8-bit, its differences stored around one half. */
  private fieldEncoded = false;
  private patch: Target | null = null;
  /** The source is a RAW's half-floats (see raw.ts), and so are the textures drawn from it. */
  private deep = false;
  private histogramTarget: Target | null = null;
  private curve: WebGLTexture | null = null;
  private curveBaked = '';
  /** The masks' own curves and mixers (masks.ts maskTable), and what they were baked from. */
  private maskTableTex: WebGLTexture | null = null;
  private maskTableBaked = '';
  private maskTableUsed = false;
  /** The source is a RAW (deep or not), which a profile treats as having no look of its own. */
  private raw = false;
  /** The profile's colour table, and which look it holds. */
  private lookTex: WebGLTexture | null = null;
  private lookBaked: LookId | null = null;
  /** The photo's camera as fitted (camera-match.ts), for Camera Matching; its table, and which fit that is. */
  private cameraFit: CameraFit | null = null;
  private cameraTex: WebGLTexture | null = null;
  private cameraBaked = '';
  private userProfile: BakedProfile | null = null;
  private userTex: WebGLTexture | null = null;
  private userBaked: BakedProfile | null = null;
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
  /** The preview at the mask layers' size, for Auto Mask strokes; made the first time one is drawn. */
  private guide: Guide | null = null;
  private guideFrom: ImageBitmap | null = null;
  private guides = 0;
  /** The photo's lens profile, if lens corrections found one (see lens.ts). */
  private lensProfile: LensProfile | null = null;
  readonly maxTextureSize: number;
  /**
   * Whether this computer can draw into half-float textures, which a RAW's
   * pixels above white need; without it a RAW is opened clipped, at 8 bits.
   */
  readonly canDrawDeep: boolean;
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
    this.canDrawDeep = gl.getExtension('EXT_color_buffer_float') !== null;
    this.luma = this.compile(LUMA);
    this.blur = this.compile(BLUR);
    this.develop = this.compile(DEVELOP);
    this.fieldProgram = this.compile(FIELD);
    this.patchProgram = this.compile(PATCH);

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

  private texture(width: number, height: number, source?: ImageBitmap | DeepPixels, mipmaps = false, deep = false): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    if (!texture) throw new EditorUnsupported();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (source && 'data' in source) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, source.width, source.height, 0, gl.RGBA, gl.HALF_FLOAT, source.data);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    } else if (source) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    else if (deep) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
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

  private target(width: number, height: number, deep = false): Target {
    const { gl } = this;
    const texture = this.texture(width, height, undefined, false, deep);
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
   * A RAW passes its half-floats as `deep` (drawn in place of `preview`,
   * which the pickers still read); see raw.ts. `raw` says the photo is a RAW
   * even when it comes clipped at 8 bits, so it gets a RAW's default profile.
   */
  setSource(preview: ImageBitmap, original: Size, deep?: DeepPixels, raw = !!deep): void {
    if (deep && !this.canDrawDeep) throw new Error('This computer can’t draw a RAW’s full range.');
    if (this.preview) this.gl.deleteTexture(this.preview);
    this.dropTarget(this.baseA);
    this.dropTarget(this.baseB);
    this.dropTarget(this.retouched);
    this.retouched = null;
    this.retouchKey = '';
    if (this.deep !== !!deep) {
      this.dropTarget(this.patch);
      this.patch = null;
    }
    this.deep = !!deep;
    this.raw = raw;
    this.preview = this.texture(preview.width, preview.height, deep ?? preview, true);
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
    this.guide = null;
    this.guideFrom = preview;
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

  private buildBase(gains: [number, number, number], source: WebGLTexture, sourceKey: string): void {
    const key = `${gains.map((g) => g.toFixed(5)).join()}|${sourceKey}`;
    if (key === this.baseKey || !this.baseA || !this.baseB) return;
    const { gl } = this;
    let u = this.use(this.luma);
    this.bind(0, source);
    gl.uniform1i(u('uSrc'), 0);
    gl.uniform3fv(u('uGains'), gains);
    gl.uniform2f(u('uOutPx'), this.baseA.width, this.baseA.height);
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

  /** The masks' curves and mixers as a table, baked again only when one changed; null when no mask has either. */
  private maskTableTexture(masks: readonly Mask[]): WebGLTexture | null {
    const { gl } = this;
    const key = JSON.stringify(masks.filter((mask) => !mask.off).slice(0, MAX_MASKS).map((mask) => mask.crs ?? null));
    if (key === this.maskTableBaked) return this.maskTableUsed ? this.maskTableTex : null;
    const table = maskTable(masks);
    this.maskTableBaked = key;
    this.maskTableUsed = table !== null;
    if (!table) return null;
    if (!this.maskTableTex) {
      const texture = gl.createTexture();
      if (!texture) throw new EditorUnsupported();
      this.maskTableTex = texture;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.maskTableTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, MASK_TABLE_WIDTH, MASK_TABLE_HEIGHT, 0, gl.RGBA, gl.UNSIGNED_BYTE, table);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    return this.maskTableTex;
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
   * The fitted camera Camera Matching draws this photo with: the one for its
   * camera, or null when there is none good enough (it then draws Standard).
   */
  setCameraFit(fit: CameraFit | null): void {
    this.cameraFit = fitUsable(fit) ? fit : null;
  }

  /**
   * The brought profile (user-profiles.ts) this photo may name in
   * `crs.CameraProfile`, baked; the editor passes the one by that name.
   */
  setUserProfile(profile: BakedProfile | null): void {
    this.userProfile = profile;
  }

  /** A brought profile's table as a 3D texture, made again only for another profile. */
  private userTexture(profile: BakedProfile): WebGLTexture {
    const { gl } = this;
    if (this.userTex && this.userBaked === profile) return this.userTex;
    if (!this.userTex) {
      const texture = gl.createTexture();
      if (!texture) throw new EditorUnsupported();
      this.userTex = texture;
    }
    gl.bindTexture(gl.TEXTURE_3D, this.userTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, USER_LUT, USER_LUT, USER_LUT, 0, gl.RGBA, gl.FLOAT, profile.lut);
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, wrap, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    this.userBaked = profile;
    return this.userTex;
  }

  /** A fitted camera's colour table as a 3D texture, made again only for another fit. */
  private cameraTexture(fit: CameraFit): WebGLTexture {
    const { gl } = this;
    const key = `${fit.camera}|${fit.style}|${fit.fittedAt}`;
    if (this.cameraTex && this.cameraBaked === key) return this.cameraTex;
    if (!this.cameraTex) {
      const texture = gl.createTexture();
      if (!texture) throw new EditorUnsupported();
      this.cameraTex = texture;
    }
    const [H, S, V] = fit.dims;
    const table = new Float32Array(H * S * V * 4);
    for (let c = 0; c < H * S * V; c++) {
      table[c * 4] = fit.table[c * 3];
      table[c * 4 + 1] = fit.table[c * 3 + 1];
      table[c * 4 + 2] = fit.table[c * 3 + 2];
      table[c * 4 + 3] = 1;
    }
    gl.bindTexture(gl.TEXTURE_3D, this.cameraTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, H, S, V, 0, gl.RGBA, gl.FLOAT, table);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    this.cameraBaked = key;
    return this.cameraTex;
  }

  /** The look's colour table as a 3D texture (hue wraps round), made again only for another look. */
  private lookTexture(look: LookSpec): WebGLTexture | null {
    const { gl } = this;
    if (this.lookTex && this.lookBaked === look.id) return this.lookTex;
    const table = lookTable(look);
    if (!table) return null;
    if (!this.lookTex) {
      const texture = gl.createTexture();
      if (!texture) throw new EditorUnsupported();
      this.lookTex = texture;
    }
    const { hue, saturation, value } = LOOK_TABLE;
    gl.bindTexture(gl.TEXTURE_3D, this.lookTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, hue, saturation, value, 0, gl.RGBA, gl.FLOAT, table);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    this.lookBaked = look.id;
    return this.lookTex;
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
      const auto = mask.parts.some((p) => p.kind === 'brush' && p.strokes.some((s) => s.auto));
      const { layer } = drawShapes(mask, width, height, this.mattes, auto ? (this.guideFor(width, height) ?? undefined) : undefined);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, slot, width, height, 1, gl.RGBA, gl.UNSIGNED_BYTE, layer);
      this.maskKeys[slot] = key;
    });
    return uniforms;
  }

  /** The photo's own colours at the mask layers' size, for Auto Mask. */
  private guideFor(width: number, height: number): Guide | null {
    if (this.guide) return this.guide;
    const from = this.guideFrom;
    if (!from) return null;
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!context) return null;
    context.drawImage(from, 0, 0, width, height);
    this.guide = { id: `g${++this.guides}`, data: context.getImageData(0, 0, width, height).data, width, height };
    return this.guide;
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
    /** Find dust's sensitivity, 0–100; undefined draws the picture. */
    dust?: number,
  ): (name: string) => WebGLUniformLocation | null {
    const { gl } = this;
    const gains = whiteBalanceGains(recipe.temp, recipe.tint);
    const small = this.previewSource(recipe.spots);
    this.buildBase(gains, small.texture, this.retouchKey);
    const curve = curvesInUse(recipe.crs) ? this.curveTexture(recipe) : null;
    const masks = this.prepareMasks(recipe.masks);
    const maskTableTex = this.maskTableTexture(recipe.masks);
    const u = this.use(this.develop);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.maskArray);
    gl.uniform1i(u('uMasks'), 3);
    gl.uniform1i(u('uMaskCount'), masks.count);
    gl.uniform4fv(u('uMaskInfo'), masks.info);
    gl.uniform4fv(u('uMaskLight'), masks.light);
    gl.uniform4fv(u('uMaskLight2'), masks.light2);
    gl.uniform4fv(u('uMaskTone'), masks.tone);
    gl.uniform4fv(u('uMaskLook'), masks.look);
    gl.uniform4fv(u('uMaskDetail'), masks.detail);
    gl.uniform4fv(u('uMaskBright'), masks.brightness);
    gl.uniform4fv(u('uMaskColour'), masks.colour);
    gl.uniform3fv(u('uMaskSamples'), masks.samples);
    gl.uniform4fv(u('uMaskGrade0'), masks.grade0);
    gl.uniform4fv(u('uMaskGrade1'), masks.grade1);
    gl.uniform4fv(u('uMaskGrade2'), masks.grade2);
    gl.uniform1f(u('uMaskGradeOn'), masks.gradeOn ? 1 : 0);
    gl.uniform1i(u('uOverlay'), overlay >= 0 ? masks.slots.indexOf(overlay) : -1);
    gl.uniform3fv(u('uOverlayColour'), OVERLAY_COLOUR);
    this.bind(0, source.texture);
    this.bind(1, this.baseA!.texture);
    this.bind(2, curve ?? this.baseA!.texture);
    gl.uniform1i(u('uSrc'), 0);
    gl.uniform1i(u('uBase'), 1);
    gl.uniform1i(u('uCurve'), 2);
    this.bind(6, maskTableTex ?? this.baseA!.texture);
    gl.uniform1i(u('uMaskTable'), 6);
    gl.uniform1f(u('uMaskTableOn'), maskTableTex ? 1 : 0);

    // The profile; a RAW's sensor white sits RAW_LIFT_EV above the screen's.
    // Camera Matching draws the photo's fitted camera, or Standard without one
    // (and nothing on a photo that is not a RAW: its camera already drew it).
    // A brought profile named by the recipe: a .cube over the photo's own
    // base (Standard on a RAW, nothing else on anything else), a .dcp in
    // place of the profile on a RAW (and nothing on anything else).
    const named = typeof recipe.crs.CameraProfile === 'string' ? recipe.crs.CameraProfile.trim().toLowerCase() : '';
    const user = this.userProfile && named === this.userProfile.name.trim().toLowerCase() ? this.userProfile : null;
    let look = user ? (this.raw && user.kind === 'cube' ? lookById('standard') : null) : lookFor(recipe.crs, this.raw);
    const fit = look?.id === 'camera' ? (this.raw ? this.cameraFit : null) : null;
    if (look?.id === 'camera' && !fit) look = this.raw ? lookById('standard') : null;
    const drawUser = user && (user.kind === 'cube' || this.raw) ? user : null;
    const userAmount = drawUser ? lookAmount(recipe.crs) : 0;
    // Under a .cube the base is drawn as made; Amount is the .cube's.
    const amount = look ? (drawUser ? 1 : lookAmount(recipe.crs)) : 0;
    gl.activeTexture(gl.TEXTURE5);
    gl.uniform1i(u('uUserLut'), 5);
    gl.bindTexture(gl.TEXTURE_3D, drawUser && userAmount > 0 ? this.userTexture(drawUser) : null);
    gl.uniform1f(u('uUserAmount'), drawUser ? userAmount : 0);
    gl.activeTexture(gl.TEXTURE4);
    gl.uniform1i(u('uLookTable'), 4);
    if (drawUser?.tone && userAmount > 0) {
      // A .dcp's own tone curve, as a fitted camera's is drawn; its colour is the table above.
      gl.bindTexture(gl.TEXTURE_3D, null);
      gl.uniform3f(u('uLookDims'), LOOK_TABLE.hue, LOOK_TABLE.saturation, LOOK_TABLE.value);
      gl.uniform1fv(u('uToneTable'), drawUser.tone.table);
      gl.uniform4f(u('uToneSpan'), FIT_TONE.lo, FIT_TONE.hi, drawUser.tone.ends[0], drawUser.tone.ends[1]);
      gl.uniform4f(u('uLookTone'), 2, 1, 1, 1);
      gl.uniform2f(u('uLook'), userAmount, 0);
    } else if (fit && amount > 0) {
      gl.bindTexture(gl.TEXTURE_3D, this.cameraTexture(fit));
      gl.uniform3f(u('uLookDims'), fit.dims[0], fit.dims[1], fit.dims[2]);
      gl.uniform1fv(u('uToneTable'), fit.tone);
      gl.uniform4f(u('uToneSpan'), FIT_TONE.lo, FIT_TONE.hi, fit.toneEnds[0], fit.toneEnds[1]);
      gl.uniform4f(u('uLookTone'), 2, 1, 1, 1);
      gl.uniform2f(u('uLook'), amount, 2);
    } else {
      const tone = look && amount > 0 ? lookTone(look, this.raw, this.raw ? 2 ** RAW_LIFT_EV : 1) : null;
      const table = look && amount > 0 ? this.lookTexture(look) : null;
      gl.bindTexture(gl.TEXTURE_3D, table);
      gl.uniform3f(u('uLookDims'), LOOK_TABLE.hue, LOOK_TABLE.saturation, LOOK_TABLE.value);
      gl.uniform4f(u('uLookTone'), tone?.on ? 1 : 0, tone?.p ?? 1, tone?.g ?? 1, tone?.w ?? 1);
      gl.uniform2f(u('uLook'), amount, table ? 1 : 0);
    }

    const lens = before ? null : this.lensWarp(recipe);
    const mapping = sourceMapping(geometry, warpFrom(recipe.crs), this.original.width, this.original.height, lens);
    gl.uniformMatrix3fv(u('uOutToCentred'), false, mat3ToGl(mapping.outToCentred));
    gl.uniformMatrix3fv(u('uCentredToSource'), false, mat3ToGl(mapping.centredToSource));
    gl.uniform2fv(u('uHalf'), mapping.half);
    gl.uniform1f(u('uBarrel'), mapping.barrel);
    gl.uniform4f(u('uLensMain'), lens ? lens.fill : 0, lens?.g ?? 0, lens?.poly[4] ?? 0, lens?.vignettingAmount ?? 0);
    gl.uniform4fv(u('uLensPoly'), lens ? lens.poly.slice(0, 4) : [1, 0, 0, 0]);
    gl.uniform3fv(u('uLensRed'), lens?.red ?? [1, 0, 0]);
    gl.uniform3fv(u('uLensBlue'), lens?.blue ?? [1, 0, 0]);
    gl.uniform4f(u('uLensVig'), lens?.gv ?? 0, ...(lens?.vignetting ?? [0, 0, 0]));
    gl.uniform4f(u('uTile'), 0, 0, 1, 1);
    gl.uniform3fv(u('uGains'), gains);
    gl.uniform3fv(u('uBackground'), background);
    gl.uniform1f(u('uExposure'), recipe.exposure);
    gl.uniform1f(u('uBrightness'), recipe.brightness / 100);
    gl.uniform1f(u('uContrast'), recipe.contrast / 100);
    gl.uniform1f(u('uHighlights'), recipe.highlights / 100);
    gl.uniform1f(u('uShadows'), recipe.shadows / 100);
    gl.uniform1f(u('uWhites'), recipe.whites / 100);
    gl.uniform1f(u('uBlacks'), recipe.blacks / 100);
    gl.uniform1f(u('uVibrance'), recipe.vibrance / 100);
    gl.uniform1f(u('uSaturation'), recipe.saturation / 100);
    gl.uniform1f(u('uMono'), recipe.mono ? 1 : 0);
    gl.uniform1f(u('uBypass'), before ? 1 : 0);
    if (dust === undefined) gl.uniform3f(u('uDust'), 0, 0, 0);
    else {
      const reach = Math.max(1, DUST_REACH * Math.max(source.width, source.height));
      gl.uniform3f(u('uDust'), 1, 3 * Math.pow(2, (Math.min(100, Math.max(0, dust)) / 100) * 5), Math.log2(reach));
    }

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

  /** The preview to draw from: the photograph, with `spots` taken away. */
  private previewSource(spots: readonly Spot[]): { texture: WebGLTexture; width: number; height: number; mipmaps: boolean } {
    const texture = this.retouch(spots);
    return { texture, ...this.previewSize, mipmaps: true };
  }

  /**
   * The preview with the spots applied, made again only when they change.
   * Spots are drawn in order, each onto the result of those before it.
   */
  private retouch(spots: readonly Spot[]): WebGLTexture {
    const key = spotsKey(spots);
    if (!key) {
      this.retouchKey = '';
      return this.preview!;
    }
    if (this.retouched && key === this.retouchKey) return this.retouched.texture;
    const { gl } = this;
    const { width, height } = this.previewSize;
    if (!this.retouched) this.retouched = this.target(width, height, this.deep);
    const read = gl.createFramebuffer();
    if (!read) throw new EditorUnsupported();
    gl.bindFramebuffer(gl.FRAMEBUFFER, read);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.preview!, 0);
    gl.bindTexture(gl.TEXTURE_2D, this.retouched.texture);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(read);
    this.applySpots(this.retouched.texture, width, height, spots);
    gl.bindTexture(gl.TEXTURE_2D, this.retouched.texture);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    this.retouchKey = key;
    return this.retouched.texture;
  }

  /** The heal field's target: half-float where the browser can draw into one. */
  private fieldTarget(): Target {
    if (this.field) return this.field;
    const { gl } = this;
    const levels = Math.log2(FIELD_EDGE) + 1;
    const make = (format: number): Target | null => {
      const texture = gl.createTexture();
      const framebuffer = gl.createFramebuffer();
      if (!texture || !framebuffer) throw new EditorUnsupported();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, levels, format, FIELD_EDGE, FIELD_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (complete) return { texture, framebuffer, width: FIELD_EDGE, height: FIELD_EDGE };
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texture);
      return null;
    };
    const float = gl.getExtension('EXT_color_buffer_float') ? make(gl.RGBA16F) : null;
    this.fieldEncoded = !float;
    this.field = float ?? make(gl.RGBA8);
    if (!this.field) throw new EditorUnsupported();
    return this.field;
  }

  /**
   * Heals or clones each spot into `texture` (`width` × `height`, the
   * photograph at any size), in place: each spot is drawn into a patch from
   * the texture as it stands, then copied back over its box.
   */
  private applySpots(texture: WebGLTexture, width: number, height: number, spots: readonly Spot[]): void {
    const { gl } = this;
    const field = this.fieldTarget();
    if (!this.patch) this.patch = this.target(PATCH_EDGE, PATCH_EDGE, this.deep);
    const patch = this.patch;
    const long = Math.max(width, height);
    const points = new Float32Array(MAX_SPOT_POINTS * 2);
    for (const spot of spots) {
      const pts = spotPoints(spot);
      const count = Math.min(MAX_SPOT_POINTS, Math.floor(pts.length / 2));
      if (!count) continue;
      points.fill(0);
      points.set(pts.slice(0, count * 2));
      const radius = Math.max(0.5, spot.size * long);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < count; i++) {
        minX = Math.min(minX, pts[i * 2] * width);
        maxX = Math.max(maxX, pts[i * 2] * width);
        minY = Math.min(minY, pts[i * 2 + 1] * height);
        maxY = Math.max(maxY, pts[i * 2 + 1] * height);
      }
      const pad = radius + 2;
      const x0 = Math.max(0, Math.floor(minX - pad));
      const y0 = Math.max(0, Math.floor(minY - pad));
      const x1 = Math.min(width, Math.ceil(maxX + pad));
      const y1 = Math.min(height, Math.ceil(maxY + pad));
      if (x1 <= x0 || y1 <= y0) continue;
      const shape = (u: (name: string) => WebGLUniformLocation | null) => {
        gl.uniform2fv(u('uPoints'), points);
        gl.uniform1i(u('uCount'), count);
        gl.uniform2f(u('uPx'), width, height);
        gl.uniform1f(u('uRadius'), radius);
        gl.uniform1f(u('uFeather'), spot.feather / 100);
      };
      const heal = spot.kind === 'heal';
      // The field covers the spot and a ring as wide as the spot round it.
      const ring = radius + 2;
      const fx = x0 - ring;
      const fy = y0 - ring;
      const fwPx = x1 - x0 + ring * 2;
      const fhPx = y1 - y0 + ring * 2;
      const scale = Math.min(1, FIELD_EDGE / Math.max(fwPx, fhPx));
      const fw = Math.max(1, Math.round(fwPx * scale));
      const fh = Math.max(1, Math.round(fhPx * scale));
      const box = [fx / width, fy / height, fwPx / width, fhPx / height] as const;
      if (heal) {
        const u = this.use(this.fieldProgram);
        this.bind(0, texture);
        gl.uniform1i(u('uCur'), 0);
        shape(u);
        gl.uniform4f(u('uBox'), ...box);
        gl.uniform2f(u('uFieldPx'), fw, fh);
        gl.uniform2f(u('uOffset'), spot.dx, spot.dy);
        gl.uniform1f(u('uEncode'), this.fieldEncoded ? 1 : 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, field.framebuffer);
        gl.viewport(0, 0, FIELD_EDGE, FIELD_EDGE);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        this.pass(field, fw, fh);
        gl.bindTexture(gl.TEXTURE_2D, field.texture);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
      const u = this.use(this.patchProgram);
      this.bind(0, texture);
      this.bind(1, field.texture);
      gl.uniform1i(u('uCur'), 0);
      gl.uniform1i(u('uField'), 1);
      shape(u);
      gl.uniform2f(u('uOffset'), spot.dx, spot.dy);
      gl.uniform4f(u('uBox'), ...box);
      gl.uniform2f(u('uFieldScale'), fw / FIELD_EDGE, fh / FIELD_EDGE);
      gl.uniform1f(u('uLod'), Math.max(0, Math.log2(Math.max(1, radius * scale)) - 1.5));
      gl.uniform1f(u('uHeal'), heal ? 1 : 0);
      gl.uniform1f(u('uOpacity'), spot.opacity / 100);
      gl.uniform1f(u('uEncode'), this.fieldEncoded ? 1 : 0);
      gl.uniform1f(u('uTop'), this.deep ? 65504 : 1);
      for (let ty = y0; ty < y1; ty += PATCH_EDGE) {
        for (let tx = x0; tx < x1; tx += PATCH_EDGE) {
          const tw = Math.min(PATCH_EDGE, x1 - tx);
          const th = Math.min(PATCH_EDGE, y1 - ty);
          gl.uniform2f(u('uOrigin'), tx, ty);
          this.pass(patch, tw, th);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, tx, ty, 0, 0, tw, th);
        }
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /**
   * Part of the photograph as Remove sees it, with `spots` taken away, in
   * the preview's pixels: `box` is 0–1 of the width and height, [x0, y0,
   * x1, y1]. For choosing where a new spot takes its pixels from.
   */
  retouchedPixels(spots: readonly Spot[], box: readonly [number, number, number, number]): { pixels: Pixels; left: number; top: number; width: number; height: number } | null {
    if (!this.preview || this.lost) return null;
    const { gl } = this;
    const texture = this.retouch(spots);
    const { width, height } = this.previewSize;
    const left = Math.max(0, Math.min(width - 1, Math.floor(box[0] * width)));
    const top = Math.max(0, Math.min(height - 1, Math.floor(box[1] * height)));
    const right = Math.max(left + 1, Math.min(width, Math.ceil(box[2] * width)));
    const bottom = Math.max(top + 1, Math.min(height, Math.ceil(box[3] * height)));
    const w = right - left;
    const h = bottom - top;
    const data = new Uint8Array(w * h * 4);
    const read = gl.createFramebuffer();
    if (!read) return null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, read);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    // Texture rows run from the top of the photograph, so this is top row first.
    if (this.deep) {
      // Half-floats read back as floats; the search for a source wants 8 bits.
      const floats = new Float32Array(w * h * 4);
      gl.readPixels(left, top, w, h, gl.RGBA, gl.FLOAT, floats);
      for (let i = 0; i < floats.length; i++) data[i] = Math.round(Math.min(1, Math.max(0, floats[i])) * 255);
    } else {
      gl.readPixels(left, top, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(read);
    return { pixels: { data, width: w, height: h }, left, top, width, height };
  }

  /**
   * Draws into the canvas at its own pixel size. `geometry` defaults to the
   * recipe's; the crop tool passes the whole frame instead. With `split`
   * (0–1), the part left of that line is drawn as it was before editing.
   * With `region`, only that part of the canvas is drawn: zoomed in, the
   * canvas is many times the window and most of it is out of sight.
   */
  draw(
    recipe: Recipe,
    { before = false, geometry = recipe, background = [0.1, 0.1, 0.1], split, overlay = -1, dust, region }: {
      before?: boolean;
      geometry?: Geometry;
      background?: [number, number, number];
      split?: number;
      /** Which of recipe.masks to tint red, as the Masks tool's overlay shows it. */
      overlay?: number;
      /** Find dust: the photograph as spots on black, at this sensitivity (0–100). */
      dust?: number;
      /** The part of the canvas to draw, in its pixels from the top left: [x, y, width, height]. */
      region?: readonly [number, number, number, number];
    } = {},
  ): void {
    if (!this.preview || this.lost) return;
    const { gl } = this;
    const { width, height } = this.canvas;
    // Scissor boxes count from the bottom left.
    const box: [number, number, number, number] = region ? clipBox(region[0], height - region[1] - region[3], region[2], region[3], width, height) : [0, 0, width, height];
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(...box);
    this.setDevelop(recipe, geometry, this.previewSource(recipe.spots), before, background, { width, height }, overlay, dust);
    this.pass(null, width, height);
    if (split !== undefined && !before && split > 0 && dust === undefined) {
      gl.scissor(...clipBox(box[0], box[1], box[2], box[3], Math.round(width * Math.min(1, split)), height));
      this.setDevelop(recipe, geometry, this.previewSource(recipe.spots), true, background, { width, height });
      this.pass(null, width, height);
    }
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
    this.setDevelop(recipe, recipe, this.previewSource(recipe.spots), before, [0, 0, 0], { width, height });
    this.pass(this.histogramTarget, width, height);
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return countPixels(pixels);
  }

  /** The lens profile for this photo, or null; lens corrections draw it when the recipe turns them on. */
  setLensProfile(profile: LensProfile | null): void {
    this.lensProfile = profile;
  }

  /** The profile as this recipe draws it, or null. */
  lensWarp(recipe: Recipe): LensWarp | null {
    return lensWarp(this.lensProfile, recipe.crs, this.original.width, this.original.height);
  }

  /**
   * The photograph's own colour (linear RGB, before any edit) under a point
   * of the picture as drawn with `geometry`, averaged over a small patch.
   * Null off the picture. For the white balance and colour pickers.
   */
  sourceColour(recipe: Recipe, geometry: Geometry, u: number, v: number): [number, number, number] | null {
    const picks = this.picks;
    if (!picks) return null;
    const mapping = sourceMapping(geometry, warpFrom(recipe.crs), this.original.width, this.original.height, this.lensWarp(recipe));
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
   * `longEdge`), drawn from `full` — the whole original, decoded (a RAW's
   * as half-floats when it was opened that way).
   */
  renderFull(full: ImageBitmap | DeepPixels, recipe: Recipe, longEdge?: number): ImageData {
    if ('data' in full !== this.deep) throw new Error('The saved copy was drawn from the wrong kind of pixels.');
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
    if (recipe.spots.length) {
      this.applySpots(texture, full.width, full.height, recipe.spots);
      if (mipmaps) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
    }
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

  /**
   * A small picture of the photo with `recipe`, drawn from the preview already
   * on the graphics card (its mipmaps do the shrinking): the profile browser's
   * thumbnails. A handful take a few milliseconds.
   */
  renderSmall(recipe: Recipe, longEdge: number): ImageData {
    if (!this.preview || this.lost) throw new Error('The editor lost its graphics. Close it and open the photo again.');
    const { gl } = this;
    const size = outputSize(recipe, this.original.width, this.original.height);
    const factor = Math.min(1, longEdge / Math.max(size.width, size.height));
    const width = Math.max(1, Math.round(size.width * factor));
    const height = Math.max(1, Math.round(size.height * factor));
    const target = this.target(width, height);
    const out = new ImageData(width, height);
    const buffer = new Uint8Array(width * height * 4);
    try {
      this.setDevelop(recipe, recipe, this.previewSource(recipe.spots), false, [0, 0, 0], { width, height });
      this.pass(target, width, height);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, buffer);
      for (let row = 0; row < height; row++) {
        const from = (height - 1 - row) * width * 4;
        out.data.set(buffer.subarray(from, from + width * 4), row * width * 4);
      }
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.dropTarget(target);
    }
    return out;
  }

  /**
   * renderFull without holding the page while the graphics card works: each
   * tile is read back into a buffer the card fills in its own time, and the
   * page waits for it between frames. For Send and Export, which draw photo
   * after photo while someone goes on culling and editing.
   */
  async renderFullAsync(full: ImageBitmap | DeepPixels, recipe: Recipe, longEdge?: number): Promise<ImageData> {
    if ('data' in full !== this.deep) throw new Error('The saved copy was drawn from the wrong kind of pixels.');
    if (!this.preview || this.lost) throw new Error('The editor lost its graphics. Close it and open the photo again.');
    const { gl } = this;
    const size = outputSize(recipe, this.original.width, this.original.height);
    const factor = longEdge ? Math.min(1, longEdge / Math.max(size.width, size.height)) : 1;
    const width = Math.max(1, Math.round(size.width * factor));
    const height = Math.max(1, Math.round(size.height * factor));
    const sourceScale = (factor * full.width) / this.original.width;
    const mipmaps = sourceScale < 0.8 || needsNeighbours(effectsFrom(recipe.crs)) || masksNeedNeighbours(recipe.masks);
    const texture = 'data' in full ? await this.textureInStrips(full, mipmaps) : this.texture(full.width, full.height, full, mipmaps);
    if (recipe.spots.length) {
      this.applySpots(texture, full.width, full.height, recipe.spots);
      if (mipmaps) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
    }
    const tile = Math.min(EXPORT_TILE, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number);
    const target = this.target(tile, tile);
    const out = new ImageData(width, height);
    const buffer = new Uint8Array(tile * tile * 4);
    const pack = gl.createBuffer();
    if (!pack) throw new EditorUnsupported();
    try {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, buffer.byteLength, gl.STREAM_READ);
      // Nothing else draws with this engine while it waits, so this holds for every tile.
      const u = this.setDevelop(recipe, recipe, { texture, width: full.width, height: full.height, mipmaps }, false, [0, 0, 0], { width, height });
      for (let y0 = 0; y0 < height; y0 += tile) {
        for (let x0 = 0; x0 < width; x0 += tile) {
          const tw = Math.min(tile, width - x0);
          const th = Math.min(tile, height - y0);
          gl.uniform4f(u('uTile'), x0 / width, y0 / height, tw / width, th / height);
          this.pass(target, tw, th);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
          gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, 0);
          await this.finished();
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
          gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, buffer, 0, tw * th * 4);
          // readPixels starts at the bottom row.
          for (let row = 0; row < th; row++) {
            const from = (th - 1 - row) * tw * 4;
            out.data.set(buffer.subarray(from, from + tw * 4), ((y0 + row) * width + x0) * 4);
          }
        }
      }
    } finally {
      if (!this.lost) {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        gl.deleteBuffer(pack);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        this.dropTarget(target);
        gl.deleteTexture(texture);
      }
    }
    return out;
  }

  /**
   * A deep (RAW) photo handed to the graphics card a band of rows at a time,
   * letting the page move between bands: a 24-megapixel RAW is 190 MB of
   * half-floats, which in one call holds the page for a good part of a second.
   */
  private async textureInStrips(source: DeepPixels, mipmaps: boolean): Promise<WebGLTexture> {
    const { gl } = this;
    const texture = this.texture(source.width, source.height, undefined, false, true);
    const rows = Math.max(1, Math.floor((8 << 20) / (source.width * 8)));
    try {
      for (let y = 0; y < source.height; y += rows) {
        if (this.lost) throw new Error('The editor lost its graphics. Close it and open the photo again.');
        const band = Math.min(rows, source.height - y);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, source.width, band, gl.RGBA, gl.HALF_FLOAT, source.data.subarray(y * source.width * 4, (y + band) * source.width * 4));
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    } catch (err) {
      if (!this.lost) gl.deleteTexture(texture);
      throw err;
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (mipmaps) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    }
    return texture;
  }

  /** Resolves once the graphics card has done everything asked of it so far, without blocking the page. */
  private async finished(): Promise<void> {
    const { gl } = this;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) throw new EditorUnsupported();
    gl.flush();
    try {
      for (;;) {
        if (this.lost) throw new Error('The editor lost its graphics. Close it and open the photo again.');
        const state = gl.clientWaitSync(sync, 0, 0);
        if (state === gl.ALREADY_SIGNALED || state === gl.CONDITION_SATISFIED) return;
        if (state === gl.WAIT_FAILED) throw new Error('The graphics card stopped answering.');
        await new Promise((resolve) => setTimeout(resolve, 4));
      }
    } finally {
      gl.deleteSync(sync);
    }
  }

  dispose(): void {
    const { gl } = this;
    if (this.preview) gl.deleteTexture(this.preview);
    if (this.curve) gl.deleteTexture(this.curve);
    if (this.maskTableTex) gl.deleteTexture(this.maskTableTex);
    if (this.lookTex) gl.deleteTexture(this.lookTex);
    if (this.cameraTex) gl.deleteTexture(this.cameraTex);
    if (this.userTex) gl.deleteTexture(this.userTex);
    if (this.maskArray) gl.deleteTexture(this.maskArray);
    this.dropTarget(this.baseA);
    this.dropTarget(this.baseB);
    this.dropTarget(this.histogramTarget);
    this.dropTarget(this.retouched);
    this.dropTarget(this.field);
    this.dropTarget(this.patch);
    this.retouched = null;
    this.field = null;
    this.patch = null;
    this.retouchKey = '';
    for (const { program } of [this.luma, this.blur, this.develop, this.fieldProgram, this.patchProgram]) gl.deleteProgram(program);
    this.preview = null;
    this.curve = null;
    this.lookTex = null;
    this.lookBaked = null;
    this.cameraTex = null;
    this.cameraBaked = '';
    this.userTex = null;
    this.userBaked = null;
    this.maskArray = null;
    this.maskKeys = [];
    this.picks = null;
    this.guide = null;
    this.guideFrom = null;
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
