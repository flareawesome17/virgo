/**
 * Tips for sliders whose shown name says too little on its own (board 305).
 * tipFor() in src/lib/photo-edit/tips.ts looks a tip up by the name a slider
 * shows, and several sliders share a name: Effects' "Amount" got the preset
 * line, Grain's "Size" the brush's, Noise's "Contrast" the Light panel's.
 * These are looked up by what the slider changes instead, and each line is
 * written from what the drawing code (skia-shader.ts, develop.ts, curve.ts,
 * geometry.ts, skia-masks.ts) does with that setting.
 *
 * A slider with none here keeps tipFor's line, which is right for it.
 */
import type { LocalKey } from '@/src/lib/photo-edit/masks';
import type { SliderKey } from '@/src/lib/photo-edit/recipe';

/** By the photo's own setting name (crs.ts), for CrsSlider. */
const CRS_TIPS: Record<string, string> = {
  // Effects: Vignette
  PostCropVignetteAmount: 'Left darkens the edges of the photo to draw the eye in; right lightens them towards white.',
  PostCropVignetteMidpoint: 'How far in the vignette reaches. Low spreads it towards the middle; high keeps it to the corners.',
  PostCropVignetteRoundness: 'Its shape: right rounds it into a circle, left squares it off towards the corners of the frame.',
  PostCropVignetteFeather: 'How soft its inner edge is: low gives a hard ring, high a long, gentle fade.',
  PostCropVignetteHighlightContrast: 'With a dark vignette, keeps bright things near the edges, like lamps or a sky, from being darkened.',
  // Effects: Grain
  GrainAmount: 'How much film-like grain lies over the photo. It shows most in the mid-tones.',
  GrainSize: 'How big each grain is. Bigger looks coarser, like faster film.',
  GrainFrequency: 'How even the grain is: low is smooth and regular, high is rougher and uneven.',
  // Detail: Sharpening
  Sharpness: 'How much edges are sharpened. Look closely before going far: too much shows as bright halos.',
  SharpenRadius: 'How wide the sharpened edges are. Small suits fine detail; larger gives a bolder look.',
  SharpenDetail: 'How fully fine texture is sharpened. Low holds back on strong edges to keep halos away; high sharpens everything fully.',
  SharpenEdgeMasking: 'Keeps sharpening to clear edges. Higher leaves smooth areas, like skin and sky, unsharpened.',
  // Detail: Noise
  LuminanceSmoothing: 'Smooths the grainy speckle of high-ISO photos. Too much makes skin look waxy.',
  LuminanceNoiseReductionDetail: 'How much fine detail the smoothing keeps. Higher keeps more, and a little more speckle with it.',
  LuminanceNoiseReductionContrast: 'Keeps small changes in brightness from being smoothed flat. Higher looks crisper but leaves some speckle.',
  ColorNoiseReduction: 'Clears coloured blotches and specks, common in dark high-ISO photos, without changing the brightness.',
  ColorNoiseReductionDetail: 'Keeps small real colour details, like thin coloured lines, from being washed out. Higher keeps more.',
  ColorNoiseReductionSmoothness: 'How completely the colour blotches are evened out. Higher evens out more.',
  // Optics
  DefringePurpleAmount: 'Takes purple fringes off high-contrast edges, like branches against a bright sky.',
  DefringePurpleHueLo: 'Where the purples treated as fringe begin. Widen the range if some fringe stays.',
  DefringePurpleHueHi: 'Where the purples treated as fringe end. Widen the range if some fringe stays.',
  DefringeGreenAmount: 'Takes green fringes off high-contrast edges, like a dark frame against a bright window.',
  DefringeGreenHueLo: 'Where the greens treated as fringe begin. Widen the range if some fringe stays.',
  DefringeGreenHueHi: 'Where the greens treated as fringe end. Widen the range if some fringe stays.',
  LensManualDistortionAmount: 'Straightens lines the lens bent. Right fixes lines that bow outwards; left, lines that bow inwards.',
  VignetteAmount: 'Right lifts the dark corners the lens left; left darkens the corners.',
  VignetteMidpoint: 'How far from the corners Lens vignetting reaches. Higher keeps it nearer the corners.',
  // Geometry
  PerspectiveVertical: 'Tilts the photo forward or back, so buildings that lean in stand straight.',
  PerspectiveHorizontal: 'Turns the photo to the left or right, to square up something shot from the side.',
  PerspectiveRotate: 'Turns the photo a little, to level a horizon or straighten an upright.',
  PerspectiveAspect: 'Stretches the photo taller or wider, to undo the squash a correction can leave.',
  PerspectiveScale: 'Zooms in or out, to hide the empty edges a correction leaves, or to show more.',
  PerspectiveX: 'Slides the photo left or right inside the frame.',
  PerspectiveY: 'Slides the photo up or down inside the frame.',
  // Light: the tone curve's regions
  ParametricHighlights: 'Bends the brightest part of the curve: up brightens it, down darkens it.',
  ParametricLights: 'Bends the light middle tones of the curve up or down.',
  ParametricDarks: 'Bends the dark middle tones of the curve up or down.',
  ParametricShadows: 'Bends the darkest part of the curve: up lifts it, down deepens it.',
  ParametricShadowSplit: 'Where Shadows give way to Darks on the curve.',
  ParametricMidtoneSplit: 'Where Darks give way to Lights on the curve.',
  ParametricHighlightSplit: 'Where Lights give way to Highlights on the curve.',
};

/** Colour grading's sliders: the photo's, and a mask's (`where` is "photo" or "mask"). */
export function gradingTip(slider: 'luminance' | 'blending' | 'balance', where: 'photo' | 'mask'): string {
  if (slider === 'luminance') {
    return where === 'photo'
      ? 'Lightens or darkens the tones this wheel tints: the shadows, midtones or highlights, or the whole photo.'
      : 'Lightens or darkens the tones this wheel tints inside the mask: its shadows, midtones or highlights, or all of it.';
  }
  if (slider === 'blending') return 'How much the shadows, midtones and highlights wheels overlap. Higher blends their colours softly into each other.';
  return 'Where shadows end and highlights begin. Right gives the highlights wheel more of the photo; left gives the shadows wheel more.';
}

/** The line for a CrsSlider, or undefined to look it up by its shown name. */
export function crsTip(name: string): string | undefined {
  const own = CRS_TIPS[name];
  if (own) return own;
  if (name.startsWith('GrayMixer')) return 'How light or dark this colour turns in black and white.';
  const lum = /^ColorGrade(Shadow|Midtone|Highlight|Global)Lum$/.exec(name);
  if (lum) return gradingTip('luminance', 'photo');
  if (name === 'ColorGradeBlending') return gradingTip('blending', 'photo');
  if (name === 'ColorGradeBalance') return gradingTip('balance', 'photo');
  return undefined;
}

/** Light and Colour sliders whose shared line says something the drawing doesn't do. */
const RECIPE_TIPS: Partial<Record<SliderKey, string>> = {
  // The shader strengthens each colour by how dull it is; nothing picks out skin.
  vibrance: 'Strengthens dull colours more than strong ones, so bright colours don’t go garish. Below zero mutes every colour.',
};

export function recipeTip(key: SliderKey): string | undefined {
  return RECIPE_TIPS[key];
}

/** A mask's own sliders: they change only the masked part. */
const MASK_TIPS: Record<LocalKey, string> = {
  exposure: 'The masked part brighter or darker, as if more or less light fell on it.',
  brightness: 'The middle tones inside the mask lighter or darker. Its pure white and black stay where they are, so a bright face keeps its detail.',
  contrast: 'Pulls the lights and darks inside the mask apart for punch, or together for a softer look.',
  highlights: 'Only the brightest parts inside the mask: down brings back detail, up brightens them.',
  shadows: 'Only the dark parts inside the mask: up opens them up, down deepens them.',
  whites: 'The brightest tones inside the mask: up makes them glow, down keeps them from burning out.',
  blacks: 'The darkest tones inside the mask: down gives deeper blacks, up a faded look.',
  temp: 'Warms the masked part towards yellow, or cools it towards blue.',
  tint: 'Moves the masked part towards magenta, or towards green.',
  hue: 'Turns every colour inside the mask round the colour wheel, half way round at either end.',
  saturation: 'Colour inside the mask stronger or weaker. Down goes towards black and white.',
  texture: 'Brings out fine detail inside the mask, or smooths it, like skin, without changing the light.',
  clarity: 'Mid-tone punch inside the mask that makes edges stand out. Down softens it.',
  dehaze: 'Cuts haze inside the mask, like a misty sky. Below zero adds haze.',
  sharpness: 'Sharpens edges inside the mask. Below zero takes the photo’s own sharpening away there.',
  noise: 'Smooths speckle inside the mask. Below zero takes the photo’s own noise reduction away there.',
};

export function maskTip(key: LocalKey): string {
  return MASK_TIPS[key];
}

/** The other mask and Remove sliders that share a name with something else. */
export const OTHER_TIPS = {
  maskAmount: 'How much of this mask’s changes show: 100% as you set them, less to tone them all down at once.',
  swatchHue: 'The colour laid over the mask. Strength sets how much of it.',
  mixerHue: 'Shifts this colour towards its neighbours, only inside the mask.',
  mixerSaturation: 'This colour stronger or weaker, only inside the mask.',
  mixerLuminance: 'This colour lighter or darker, only inside the mask.',
  // skia-masks.ts lays a stroke below full Density on its own layer, so going
  // over the same place in one stroke adds nothing; a new stroke adds more.
  brushDensity: 'The most one stroke lays down, however often it passes over the same place. Another stroke adds more.',
  brushFlow: 'How much each pass of the brush lays down. Low builds up gently as you go over the same place.',
  colourRefine: 'How far a colour can be from the ones you picked and still be in the mask. Higher takes in more.',
  spotSize: 'How big the brush is, or the chosen spot.',
  spotFeather: 'How soft the edge of the fix is. Higher blends it in more gently.',
  spotOpacity: 'How much of the fix shows. Lower lets some of what was there show through.',
} as const;
