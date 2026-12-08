/**
 * Draws a photograph through a recipe, on the GPU.
 *
 * WebGL2, three steps per frame:
 *
 *   1. luma   The photograph's brightness, small (BASE_EDGE on the long side),
 *             as log2 luminance. Shadows and Highlights act on this rather
 *             than on each pixel, so a dark coat in a bright room is treated
 *             as part of the room and keeps its texture.
 *   2. blur   That, blurred, in two passes.
 *   3. develop Every pixel of the result: where it comes from (crop, turns,
 *             straighten, as one matrix), then white balance, exposure, the
 *             local Shadows/Highlights from the blurred base, Whites, Blacks
 *             and Contrast on brightness alone (so they never shift hue), then
 *             Vibrance, Saturation and black and white.
 *
 * The base is always built from the same small copy, whatever size is being
 * drawn, so the editor's preview and a saved full-size copy agree.
 *
 * Arithmetic happens in linear light; the photograph is taken to be sRGB.
 */
import { type Geometry, outputSize, outputToSource, toMat3 } from './geometry';
import type { Recipe } from './recipe';

/** Long edge of the brightness base. */
const BASE_EDGE = 160;
/** Long edge of the copy the histogram is counted on. */
const HISTOGRAM_EDGE = 256;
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
  outColor = pack((l - (${LOG_FLOOR.toFixed(1)})) / ${LOG_SPAN.toFixed(1)});
}`;

const BLUR = `${COMMON}
uniform sampler2D uTex;
uniform vec2 uStep;
uniform float uWeights[9];
void main() {
  float v = unpack(texture(uTex, vUv)) * uWeights[0];
  for (int i = 1; i < 9; i++) {
    vec2 o = uStep * float(i);
    v += (unpack(texture(uTex, vUv + o)) + unpack(texture(uTex, vUv - o))) * uWeights[i];
  }
  outColor = pack(v);
}`;

const DEVELOP = `${COMMON}
uniform sampler2D uSrc;
uniform sampler2D uBase;
uniform mat3 uGeom;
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

void main() {
  vec2 o = uTile.xy + vUv * uTile.zw;
  vec2 s = (uGeom * vec3(o, 1.0)).xy;
  if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) {
    outColor = vec4(uBackground, 1.0);
    return;
  }
  vec3 src = texture(uSrc, s).rgb;
  if (uBypass > 0.5) {
    outColor = vec4(src, 1.0);
    return;
  }

  vec3 c = toLinear(src) * uGains * exp2(uExposure);
  float L = max(lum(c), 1e-6);
  float logL = log2(L);
  float base = unpack(texture(uBase, s)) * ${LOG_SPAN.toFixed(1)} + (${LOG_FLOOR.toFixed(1)}) + uExposure;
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
  float lifted = exp2(logL + uShadows * 1.8 * shadowZone + uHighlights * 1.4 * highlightZone);

  float x = pow(lifted, 1.0 / 2.2);
  x += uBlacks * 0.12 * (1.0 - smoothstep(0.0, 0.5, x));
  x += uWhites * 0.18 * smoothstep(0.35, 1.0, x);
  x = contrastCurve(max(x, 0.0), uContrast);
  c *= pow(x, 2.2) / L;

  float l = lum(c);
  float hi = max(c.r, max(c.g, c.b));
  float lo = min(c.r, min(c.g, c.b));
  float sat = hi > 1e-6 ? (hi - lo) / hi : 0.0;
  float vib = uVibrance > 0.0 ? uVibrance * (1.0 - sat) : uVibrance;
  c = l + (c - l) * max(1.0 + uSaturation + vib, 0.0);
  if (uMono > 0.5) c = vec3(l);

  outColor = vec4(toSrgb(softClip(c)), 1.0);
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

/** White balance as per-channel gains, brightness kept. */
export function whiteBalanceGains(temp: number, tint: number): [number, number, number] {
  const t = temp / 100;
  const m = tint / 100;
  const r = 2 ** (0.45 * t);
  const g = 2 ** (-0.3 * m);
  const b = 2 ** (-0.45 * t);
  const brightness = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [r / brightness, g / brightness, b / brightness];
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

export class PhotoEngine {
  private readonly gl: WebGL2RenderingContext;
  private readonly luma: Program;
  private readonly blur: Program;
  private readonly develop: Program;
  private readonly triangle: WebGLVertexArrayObject;
  private preview: WebGLTexture | null = null;
  private original: Size = { width: 1, height: 1 };
  private baseA: Target | null = null;
  private baseB: Target | null = null;
  /** The white balance the base was built for; it is rebuilt when that changes. */
  private baseKey = '';
  private histogramTarget: Target | null = null;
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
    this.original = { width: original.width, height: original.height };
    const factor = BASE_EDGE / Math.max(preview.width, preview.height);
    const width = Math.max(4, Math.round(preview.width * factor));
    const height = Math.max(4, Math.round(preview.height * factor));
    this.baseA = this.target(width, height);
    this.baseB = this.target(width, height);
    this.baseKey = '';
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

  private setDevelop(
    recipe: Recipe,
    geometry: Geometry,
    source: WebGLTexture,
    before: boolean,
    background: [number, number, number],
  ): (name: string) => WebGLUniformLocation | null {
    const { gl } = this;
    const gains = whiteBalanceGains(recipe.temp, recipe.tint);
    this.buildBase(gains);
    const u = this.use(this.develop);
    this.bind(0, source);
    this.bind(1, this.baseA!.texture);
    gl.uniform1i(u('uSrc'), 0);
    gl.uniform1i(u('uBase'), 1);
    gl.uniformMatrix3fv(u('uGeom'), false, toMat3(outputToSource(geometry, this.original.width, this.original.height)));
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
    return u;
  }

  /**
   * Draws into the canvas at its own pixel size. `geometry` defaults to the
   * recipe's; the crop tool passes the whole frame instead. With `split`
   * (0–1), the part left of that line is drawn as it was before editing.
   */
  draw(
    recipe: Recipe,
    { before = false, geometry = recipe, background = [0.1, 0.1, 0.1], split }: {
      before?: boolean;
      geometry?: Geometry;
      background?: [number, number, number];
      split?: number;
    } = {},
  ): void {
    if (!this.preview || this.lost) return;
    const { gl } = this;
    const { width, height } = this.canvas;
    this.setDevelop(recipe, geometry, this.preview, before, background);
    this.pass(null, width, height);
    if (split === undefined || before || split <= 0) return;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, Math.round(width * Math.min(1, split)), height);
    this.setDevelop(recipe, geometry, this.preview, true, background);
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
    this.setDevelop(recipe, recipe, this.preview, before, [0, 0, 0]);
    this.pass(this.histogramTarget, width, height);
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return countPixels(pixels);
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
    // fine detail breaks into jagged noise.
    const sourceScale = (factor * full.width) / this.original.width;
    const texture = this.texture(full.width, full.height, full, sourceScale < 0.8);
    const tile = Math.min(EXPORT_TILE, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number);
    const target = this.target(tile, tile);
    const out = new ImageData(width, height);
    const buffer = new Uint8Array(tile * tile * 4);
    try {
      const u = this.setDevelop(recipe, recipe, texture, false, [0, 0, 0]);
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
    this.dropTarget(this.baseA);
    this.dropTarget(this.baseB);
    this.dropTarget(this.histogramTarget);
    for (const { program } of [this.luma, this.blur, this.develop]) gl.deleteProgram(program);
    this.preview = null;
    // Not loseContext(): React mounts twice in development, and the second
    // engine gets the same canvas, whose context would then be dead. The
    // browser frees the context with the canvas.
  }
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
