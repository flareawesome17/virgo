/**
 * The develop shader for the phone, in SkSL: the computer's WebGL shader
 * (web/src/lib/photo-edit/engine.ts, DEVELOP) said again in the language Skia
 * runs, step for step and in the same order, so one recipe looks the same on
 * both.
 *
 * What SkSL cannot say is said another way:
 *
 * - No mipmaps or textureLod. The photograph comes as four children, each
 *   half the size of the one before, and a "level" between two is a mix of
 *   the two, as trilinear filtering mixes them.
 * - No texture arrays. Each mask that has brushes or gradients gets a child
 *   of its own, and the shader is written for that many (MASK_LAYERS below).
 * - No unsigned integers, so grain's noise is a float hash. It is the same
 *   kind of grain, not the same grains.
 * - Uniform arrays may be indexed only by a loop's counter, so the mixer's
 *   tables carry their first colour again at the end, and the masks' sums
 *   are written inside the loop rather than in a function.
 * - Children are sampled in pixels, not 0–1, so each comes with its size.
 *
 * - No 3D textures. A profile's colour table (skia-looks.ts) is a 2D picture,
 *   one block of rows per value, and the shader mixes two blocks itself.
 *
 * The brightness base and the curve are 8-bit pictures that pack a 16-bit
 * number into two channels (high, low). Unpacking is linear in the two, so
 * linear filtering still interpolates the number itself.
 */
import { MASK_TABLE_FLAGS, MASK_TABLE_ROWS, MASK_TABLE_WIDTH, MAX_MASKS, MAX_SAMPLES } from './masks';
import { LOOK_TABLE } from './looks';
import { GAIN_RANGE, TURN_RANGE } from './skia-looks';

export const LOCALITY = 0.65;
export const EDGE_STOPS = 0.9;
export const LOG_FLOOR = -14;
export const LOG_SPAN = 16;

/** Half-sized copies of the photograph the shader reads, the photograph itself included. */
export const SOURCE_LEVELS = 4;

const f = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

/** The shader for `maskLayers` masks with drawn shapes (0 to MAX_MASKS). */
export function developSource(maskLayers: number): string {
  const layers = Math.max(0, Math.min(MAX_MASKS, Math.floor(maskLayers)));
  const maskChildren = Array.from({ length: layers }, (_, i) => `uniform shader mask${i};`).join('\n');
  const maskPick = Array.from(
    { length: layers },
    (_, i) => `        ${i === 0 ? '' : 'else '}if (i == ${i}) shp = vec4(mask${i}.eval(s * uMaskPx));`,
  ).join('\n');

  return `
uniform shader src0;
uniform shader src1;
uniform shader src2;
uniform shader src3;
uniform shader base;
uniform shader curve;
uniform shader lookTable;
// Each mask's own curve and mixer (masks.ts maskTable).
uniform shader maskTable;
${maskChildren}

uniform mat3 uOutToCentred;
uniform mat3 uCentredToSource;
uniform vec2 uHalf;
uniform float uBarrel;
uniform vec4 uTile;
uniform vec2 uView;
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

uniform vec2 uSrcPx;
uniform vec2 uSrc1Px;
uniform vec2 uSrc2Px;
uniform vec2 uSrc3Px;
uniform float uMaxLod;
uniform float uViewLod;
uniform float uSrcScale;
uniform vec4 uSharpen;
uniform vec3 uNoise;
uniform vec3 uColourNoise;
uniform float uTexture;
uniform vec3 uFringe;
uniform vec4 uFringeHues;

uniform mat3 uCalibration;
uniform float uShadowTint;
uniform vec2 uLensVignette;
uniform vec4 uLensMain;
uniform vec4 uLensPoly;
uniform vec3 uLensRed;
uniform vec3 uLensBlue;
uniform vec4 uLensVig;
uniform float uDehaze;
// The profile (looks.ts, skia-looks.ts): its tone curve (on, p, g, w) and how
// strongly it and the colour table are drawn, with whether there is a table.
uniform vec4 uLookTone;
uniform vec2 uLook;
uniform float uClarity;
uniform vec2 uBasePx;
uniform float uCurveOn;
uniform float uCurveN;
uniform float uCentres[9];
uniform float uMixHue[9];
uniform float uMixSat[9];
uniform float uMixLum[9];
uniform float uGrey[9];
uniform float uMixOn;
uniform vec3 uGrade[4];
uniform vec3 uGradeShape;
uniform vec4 uVignette;
uniform float uVignetteHighlights;
uniform float uOutAspect;
uniform vec3 uGrain;
uniform vec2 uOutPx;
uniform float uRenderScale;

uniform float uMaskCount;
// The mask being made, tinted red over the picture: its slot, or -1.
uniform float uOverlay;
uniform vec4 uOverlayColour;
// Clipping shown on the picture: pure white highlights red (x), pure black shadows blue (y).
uniform vec2 uClip;
uniform vec2 uMaskPx;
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
uniform float uMaskTableOn;

const float GAMMA = 2.2;

float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 toLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float unpack(vec4 p) { return p.r + p.g / 255.0; }

vec3 perceptual(vec3 c) { return pow(max(c, 0.0), vec3(1.0 / GAMMA)); }
vec3 linearOf(vec3 p) { return pow(max(p, 0.0), vec3(GAMMA)); }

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

vec3 turnHue(vec3 p, float radians) {
  vec3 k = vec3(0.57735027);
  float c = cos(radians);
  float s = sin(radians);
  return p * c + cross(k, p) * s + k * dot(k, p) * (1.0 - c);
}

/** log2 of a luminance after the profile's tone curve, Amount weighed in stops. */
float lookLog(float logY) {
  float yp = pow(exp2(logY), uLookTone.y);
  float toned = uLookTone.w * yp / (yp + uLookTone.z);
  return logY + uLook.x * (log2(max(toned, 1e-9)) - logY);
}

/** One block of the profile's table (a value), filtered across hue and saturation. */
vec3 lookEntry(float x, float s, float block) {
  return vec3(lookTable.eval(vec2(x, block * ${f(LOOK_TABLE.saturation)} + s)).rgb) * 255.0 - 128.0;
}

/** The profile's colour table: each colour's hue turned, saturation and value scaled. */
vec3 lookColour(vec3 c) {
  vec3 pc = perceptual(c);
  float v = max(pc.r, max(pc.g, pc.b));
  if (v < 1e-5) return c;
  float x = hueOf(pc) / 360.0 * ${f(LOOK_TABLE.hue)} + 0.5;
  float s = clamp(satOf(pc), 0.0, 1.0) * ${f(LOOK_TABLE.saturation - 1)} + 0.5;
  float vv = clamp(v, 0.0, 1.0) * ${f(LOOK_TABLE.value - 1)};
  float v0 = min(floor(vv), ${f(LOOK_TABLE.value - 2)});
  vec3 raw = mix(lookEntry(x, s, v0), lookEntry(x, s, v0 + 1.0), vv - v0) / 127.0;
  vec3 e = vec3(raw.r * ${f(TURN_RANGE)}, 1.0 + raw.g * ${f(GAIN_RANGE)}, 1.0 + raw.b * ${f(GAIN_RANGE)});
  pc = turnHue(pc, radians(e.x * uLook.x));
  float g = lum(pc);
  pc = g + (pc - g) * max(1.0 + (e.y - 1.0) * uLook.x, 0.0);
  pc *= max(1.0 + (e.z - 1.0) * uLook.x, 0.0);
  return linearOf(pc);
}

float inBand(float h, float from, float to) {
  return smoothstep(from - 15.0, from, h) * (1.0 - smoothstep(to, to + 15.0, h));
}

// A mask wheel's push, from its red and green (masks.ts gradePush): blue is what leaves it without brightness.
vec3 pushOf(vec2 rg) { return vec3(rg, -(0.2126 * rg.x + 0.7152 * rg.y) / 0.0722); }

vec3 hueColour(float radians) {
  float h = radians / 6.2831853 * 6.0;
  return clamp(abs(mod(h + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
}

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z) * 2.0 - 1.0;
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 g = fract(p);
  g = g * g * (3.0 - 2.0 * g);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), g.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), g.x), g.y);
}

vec3 srcLevel(float k, vec2 uv) {
  if (k < 0.5) return vec3(src0.eval(uv * uSrcPx).rgb);
  if (k < 1.5) return vec3(src1.eval(uv * uSrc1Px).rgb);
  if (k < 2.5) return vec3(src2.eval(uv * uSrc2Px).rgb);
  return vec3(src3.eval(uv * uSrc3Px).rgb);
}
/** The photograph at a level between two copies, still encoded, as trilinear filtering reads it. */
vec3 srcBlend(vec2 uv, float lod) {
  lod = clamp(lod, 0.0, uMaxLod);
  float k = floor(lod);
  float t = lod - k;
  vec3 a = srcLevel(k, uv);
  if (t > 0.001) a = mix(a, srcLevel(k + 1.0, uv), t);
  return a;
}
// What WebGL's texture() reads from a mipmapped picture drawn smaller than
// itself: the level for this draw's scale (uViewLod), not the full size,
// which shimmers and breaks thin lines into steps.
vec3 srcRaw(vec2 uv) { return srcBlend(uv, uViewLod); }
vec3 srcAt(vec2 uv) { return toLinear(srcRaw(uv)); }
vec3 srcLod(vec2 uv, float lod) { return toLinear(srcBlend(uv, lod)); }
float plum(vec3 c) { return pow(max(lum(c), 0.0), 1.0 / GAMMA); }

vec3 detail(vec2 s, vec3 c, vec3 local) {
  vec2 texel = 1.0 / uSrcPx;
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
      float q = plum(srcAt(s + vec2(cos(a), sin(a)) * r * texel));
      float w = exp(-(q - pl) * (q - pl) / (2.0 * sigma * sigma));
      acc += q * w;
      wsum += w;
    }
    float nl = max(pow(acc / wsum, GAMMA), 1e-6);
    c *= nl / l;
    l = nl;
  }
  if (uColourNoise.x > 0.0) {
    float lod = log2(max(1.0, (2.0 + 10.0 * uColourNoise.x) * uSrcScale));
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
    edge = max(edge, abs(plum(srcAt(s + vec2(r, 0.0) * texel)) - pl));
    edge = max(edge, abs(plum(srcAt(s - vec2(r, 0.0) * texel)) - pl));
    edge = max(edge, abs(plum(srcAt(s + vec2(0.0, r) * texel)) - pl));
    edge = max(edge, abs(plum(srcAt(s - vec2(0.0, r) * texel)) - pl));
    float near = smoothstep(0.06, 0.22, edge);
    vec3 p = perceptual(c);
    float h = hueOf(p);
    float purple = max(uFringe.x, uFringe.z * 0.6) * inBand(h, uFringeHues.x, uFringeHues.y);
    float green = max(uFringe.y, uFringe.z * 0.6) * inBand(h, uFringeHues.z, uFringeHues.w);
    c = mix(c, vec3(l), clamp((purple + green) * near * smoothstep(0.1, 0.3, satOf(p)), 0.0, 1.0));
  }
  if (textureAmount != 0.0) {
    float r = max(1.0, 3.0 * uSrcScale);
    float lod = log2(r) - 0.5;
    float lb = 0.0;
    lb += lum(srcLod(s + vec2(r, r) * texel, lod));
    lb += lum(srcLod(s + vec2(-r, r) * texel, lod));
    lb += lum(srcLod(s + vec2(r, -r) * texel, lod));
    lb += lum(srcLod(s + vec2(-r, -r) * texel, lod));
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
      float q = plum(srcAt(s + vec2(cos(a), sin(a)) * r * texel));
      b += q * ((i == 0 || i == 2 || i == 4 || i == 6) ? 2.0 : 1.0);
      grad = max(grad, abs(q - pl));
    }
    b /= 16.0;
    float d = pl - b;
    d *= mix(1.0 / (1.0 + abs(d) * 25.0), 1.0, uSharpen.z);
    float edgeMask = uSharpen.w > 0.0 ? smoothstep(uSharpen.w * 0.08, uSharpen.w * 0.08 + 0.04, grad) : 1.0;
    float nl = pow(max(pl + d * sharpenAmount * 1.6 * edgeMask, 0.0), GAMMA);
    c *= nl / l;
  }
  return c;
}

// Brightness: a bend through the middle that holds 0 and 1, as engine.ts on the web.
float brightnessCurve(float x, float b) {
  if (x >= 1.0 || b == 0.0) return x;
  return pow(x, exp2(-b * 0.75));
}

float contrastCurve(float x, float k) {
  if (x > 1.0 || k == 0.0) return x;
  float sm = x * x * (3.0 - 2.0 * x);
  float flat_ = 0.5 - sin(asin(1.0 - 2.0 * x) / 3.0);
  return k > 0.0 ? mix(x, sm, k) : mix(x, flat_, -k);
}

vec3 softClip(vec3 c) {
  c = max(c, 0.0);
  float l = lum(c);
  if (l >= 1.0) return vec3(1.0);
  float m = max(c.r, max(c.g, c.b));
  if (m <= 1.0) return c;
  return l + (c - l) * ((1.0 - l) / (m - l));
}

float curveOne(float x, float row) {
  float u = clamp(x, 0.0, 1.0) * (uCurveN - 1.0) + 0.5;
  vec4 hi = vec4(curve.eval(vec2(u, 0.5)));
  vec4 lo = vec4(curve.eval(vec2(u, 1.5)));
  float v = row < 0.5 ? hi.r + lo.r / 255.0 : row < 1.5 ? hi.g + lo.g / 255.0 : hi.b + lo.b / 255.0;
  return v + max(x - 1.0, 0.0);
}

// A mask slot's own curve at x for one channel: its high and low bytes.
float maskCurveOne(float slot, float x, float channel) {
  float u = clamp(x, 0.0, 1.0) * ${f(MASK_TABLE_WIDTH - 1)} + 0.5;
  float row = slot * ${f(MASK_TABLE_ROWS)};
  vec4 hi = vec4(maskTable.eval(vec2(u, row + 0.5)));
  vec4 lo = vec4(maskTable.eval(vec2(u, row + 1.5)));
  float v = channel < 0.5 ? hi.r + lo.r / 255.0 : channel < 1.5 ? hi.g + lo.g / 255.0 : hi.b + lo.b / 255.0;
  return v + max(x - 1.0, 0.0);
}

// A texel of a mask slot's mixer row: a colour band's hue, saturation and luminance, or its switches.
vec4 maskMixerTexel(float slot, float x) {
  return vec4(maskTable.eval(vec2(x + 0.5, slot * ${f(MASK_TABLE_ROWS)} + 2.5)));
}

vec3 opponent(vec3 c) { return vec3(lum(c) * 0.5, c.r - c.g, (c.r + c.g) * 0.5 - c.b); }

void foldRange(float r, float mode, inout float baseCover, inout float product) {
  if (mode < 1.5) baseCover = max(baseCover, r);
  else if (mode < 2.5) product *= r;
  else product *= 1.0 - r;
}

vec3 balance(float t, float m) {
  vec3 g = exp2(vec3(0.45 * t, -0.3 * m, -0.45 * t));
  return g / lum(g);
}

half4 main(float2 xy) {
  vec2 o = uTile.xy + (xy / uView) * uTile.zw;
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
    return half4(uBackground, 1.0);
  }
  vec3 src = srcRaw(s);
  if (lens) {
    src.r = srcRaw((uCentredToSource * vec3(pr, 1.0)).xy).r;
    src.b = srcRaw((uCentredToSource * vec3(pb, 1.0)).xy).b;
  }
  if (uBypass > 0.5) return half4(src, 1.0);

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
    mWeight[i] = 0.0;
  }
  for (int i = 0; i < ${MAX_MASKS}; i++) {
    if (float(i) >= uMaskCount) break;
    vec4 info = uMaskInfo[i];
    vec4 det = uMaskDetail[i];
    vec4 shp = vec4(0.0);
    if (det.z + det.w > 0.5) {
${maskPick || '        shp = vec4(0.0);'}
    }
    float baseCover = det.z > 0.5 ? shp.r : 0.0;
    float product = 1.0 - shp.g;
    vec4 br = uMaskBright[i];
    if (br.w > 0.5) {
      float y = lum(src);
      foldRange(smoothstep(br.x - br.z, br.x, y) * (1.0 - smoothstep(br.y, br.y + br.z, y)), br.w, baseCover, product);
    }
    vec4 co = uMaskColour[i];
    if (co.x > 0.5) {
      vec3 here = opponent(src);
      float r = 0.0;
      for (int j = 0; j < ${MAX_SAMPLES}; j++) {
        if (float(j) >= co.z) break;
        float d = length(here - opponent(uMaskSamples[i * ${MAX_SAMPLES} + j]));
        r = max(r, 1.0 - smoothstep(co.y * 0.4, co.y, d));
      }
      foldRange(r, co.x, baseCover, product);
    }
    float m = (info.z > 0.5 ? baseCover : 1.0) * product;
    float cover = info.y > 0.5 ? 1.0 - m : m;
    float w = cover * info.x;
    mWeight[i] = w;
    hueTurn += w * abs(info.w);
    mLight += w * uMaskLight[i];
    mLight2 += w * uMaskLight2[i];
    mBrightness += w * uMaskTone[i].x;
    mLook += w * uMaskLook[i];
    mDetail += w * det.xy;
    if (float(i) == uOverlay) overlay = cover;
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

  vec4 baseTex = vec4(base.eval(s * uBasePx));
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

  float L = max(lum(c), 1e-6);
  float logL = log2(L);
  float around = unpack(baseTex) * ${f(LOG_SPAN)} + (${f(LOG_FLOOR)}) + exposure;
  // The neighbourhood through the same curve, so Clarity and the zones see what the pixel does.
  if (uLookTone.x > 0.5) around = lookLog(around);
  float edge = logL - around;
  around = mix(logL, around, ${LOCALITY.toFixed(2)} * exp(-edge * edge * ${(1 / (2 * EDGE_STOPS * EDGE_STOPS)).toFixed(3)}));

  float z = around + 2.47;
  float shadowZone = 1.0 - smoothstep(-5.0, 0.5, z);
  float highlightZone = smoothstep(-1.0, 2.5, z);
  float localL = logL + clarity * 0.6 * (logL - around) * exp(-z * z / 8.0);
  float lifted = exp2(localL + shadows * 1.8 * shadowZone + highlights * 1.4 * highlightZone);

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
    c = linearOf(vec3(curveOne(pc.r, 0.0), curveOne(pc.g, 1.0), curveOne(pc.b, 2.0)));
  }

  // Each mask's own curve, after the photo's, faded in by how much of the pixel it covers.
  if (uMaskTableOn > 0.5) {
    vec3 pc = perceptual(c);
    for (int i = 0; i < ${MAX_MASKS}; i++) {
      if (float(i) >= uMaskCount) break;
      float slot = float(i);
      if (mWeight[i] > 0.0 && maskMixerTexel(slot, ${f(MASK_TABLE_FLAGS)}).r > 0.5) {
        vec3 bent = vec3(maskCurveOne(slot, pc.r, 0.0), maskCurveOne(slot, pc.g, 1.0), maskCurveOne(slot, pc.b, 2.0));
        pc = mix(pc, bent, mWeight[i]);
      }
    }
    c = linearOf(pc);
  }

  if (uMixOn > 0.5 && uMono < 0.5) {
    vec3 pc = perceptual(c);
    float sat = satOf(pc);
    float h = hueOf(pc);
    float hs = 0.0;
    float ss = 0.0;
    float ls = 0.0;
    for (int i = 0; i < 8; i++) {
      if (h >= uCentres[i] && h < uCentres[i + 1]) {
        float t = (h - uCentres[i]) / (uCentres[i + 1] - uCentres[i]);
        hs = mix(uMixHue[i], uMixHue[i + 1], t);
        ss = mix(uMixSat[i], uMixSat[i + 1], t);
        ls = mix(uMixLum[i], uMixLum[i + 1], t);
      }
    }
    float coloured = smoothstep(0.02, 0.2, sat);
    pc = turnHue(pc, hs * 0.5236 * coloured);
    float g = lum(pc);
    pc = g + (pc - g) * max(1.0 + ss * coloured, 0.0);
    pc *= exp2(ls * 0.9 * sat);
    c = linearOf(pc);
  }

  // Each mask's own mixer, after the photo's, the same arithmetic faded in by its cover.
  if (uMaskTableOn > 0.5 && uMono < 0.5) {
    vec3 pc = perceptual(c);
    float sat = satOf(pc);
    float h = hueOf(pc);
    float band = 0.0;
    float bt = 0.0;
    for (int k = 0; k < 8; k++) {
      if (h >= uCentres[k] && h < uCentres[k + 1]) {
        band = float(k);
        bt = (h - uCentres[k]) / (uCentres[k + 1] - uCentres[k]);
      }
    }
    float coloured = smoothstep(0.02, 0.2, sat);
    for (int i = 0; i < ${MAX_MASKS}; i++) {
      if (float(i) >= uMaskCount) break;
      float slot = float(i);
      if (mWeight[i] > 0.0 && maskMixerTexel(slot, ${f(MASK_TABLE_FLAGS)}).g > 0.5) {
        vec3 m = mix(maskMixerTexel(slot, band).rgb, maskMixerTexel(slot, band + 1.0).rgb, bt) * 2.55 - 1.0;
        vec3 q = turnHue(pc, m.x * 0.5236 * coloured);
        float g = lum(q);
        q = g + (q - g) * max(1.0 + m.y * coloured, 0.0);
        q *= exp2(m.z * 0.9 * sat);
        pc = mix(pc, q, mWeight[i]);
      }
    }
    c = linearOf(pc);
  }

  // Each mask's Hue: the colour turned all the way, faded in by how much of
  // the pixel the mask covers, so a soft edge fades rather than passing
  // through the colours between.
  if (hueTurn > 0.0) {
    vec3 hp = perceptual(c);
    for (int i = 0; i < ${MAX_MASKS}; i++) {
      if (float(i) >= uMaskCount) break;
      float turnBy = uMaskInfo[i].w;
      if (turnBy != 0.0 && mWeight[i] > 0.0) hp = mix(hp, turnHue(hp, turnBy), mWeight[i]);
    }
    c = linearOf(hp);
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
      float h = hueOf(pc);
      float gs = 0.0;
      for (int i = 0; i < 8; i++) {
        if (h >= uCentres[i] && h < uCentres[i + 1]) {
          gs = mix(uGrey[i], uGrey[i + 1], (h - uCentres[i]) / (uCentres[i + 1] - uCentres[i]));
        }
      }
      grey *= exp2(gs * 1.2 * satOf(pc));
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
    for (int i = 0; i < 4; i++) {
      float weight = i == 0 ? sw : i == 1 ? clamp(1.0 - sw - hw, 0.0, 1.0) : i == 2 ? hw : 1.0;
      vec3 zone = uGrade[i];
      if (zone.y > 0.0) {
        vec3 tint = hueColour(zone.x);
        pc += weight * zone.y * 0.22 * (tint - lum(tint));
      }
      pc *= 1.0 + weight * zone.z * 0.35;
    }
    c = linearOf(pc);
  }

  // Each mask's own wheels, over the photo's, by its own Blending and Balance
  // (masks.ts maskGrade packs them: shadows, midtones, highlights, overall).
  if (uMaskGradeOn > 0.5) {
    vec3 pc = perceptual(c);
    float y = clamp(lum(pc), 0.0, 1.0);
    vec3 push = vec3(0.0);
    float lift = 1.0;
    for (int i = 0; i < ${MAX_MASKS}; i++) {
      if (float(i) >= uMaskCount) break;
      float shape = uMaskColour[i].w;
      float w = mWeight[i];
      if (shape >= 0.0 && w > 0.0) {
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
    }
    c = linearOf((pc + push) * lift);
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
    float n1 = vnoise(px / cell);
    float n2 = vnoise(px / (cell * 0.5) + 17.0);
    float n = mix(n1, (n1 + n2) * 0.7, uGrain.z);
    vec3 pc = perceptual(c);
    pc += n * uGrain.x * 0.12 * (1.0 - abs(lum(pc) * 2.0 - 1.0) * 0.6);
    c = linearOf(pc);
  }

  vec3 shown = toSrgb(softClip(c));
  if (uClip.x > 0.5 && max(shown.r, max(shown.g, shown.b)) >= 0.998) shown = vec3(1.0, 0.23, 0.19);
  else if (uClip.y > 0.5 && max(shown.r, max(shown.g, shown.b)) <= 0.002) shown = vec3(0.18, 0.42, 1.0);
  // The mask overlay: a colour over where it changes the picture, or (w = 1) the mask itself, white where it changes it.
  if (uOverlay >= 0.0) shown = uOverlayColour.w > 0.5 ? vec3(overlay) : mix(shown, uOverlayColour.rgb, overlay * 0.55);
  return half4(shown, 1.0);
}
`;
}
