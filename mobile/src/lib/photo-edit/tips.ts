/**
 * One plain line for each slider (board 212): what it does to the photo, said
 * the way a person would see it. Tap a slider's name to read it; ? shows them
 * all. Looked up by the name the slider shows, so every panel gets its tips
 * without passing them about.
 */

const TIPS: Record<string, string> = {
  // Light
  Exposure: 'The whole photo brighter or darker, as if the camera let in more or less light.',
  Brightness: 'The middle tones lighter or darker. Pure white and black stay where they are, so a bright sky keeps its detail.',
  Contrast: 'Pulls the lights and darks apart for punch, or together for a softer, flatter look.',
  Highlights: 'Only the brightest parts: bring back a white sky or a bright dress without darkening the rest.',
  Shadows: 'Brightens or darkens only the dark parts, like faces in shade. The bright sky stays as it is.',
  Whites: 'Where pure white starts. Up makes whites glow; down keeps them from burning out.',
  Blacks: 'Where pure black starts. Down gives deep, rich blacks; up gives a faded, matte look.',
  // Colour
  Temp: 'Warmer (yellow) or cooler (blue). Fixes light that came out too orange or too blue.',
  Temperature: 'Warmer (yellow) or cooler (blue). Fixes light that came out too orange or too blue.',
  Tint: 'Green or magenta. Fixes the green cast of some indoor lights.',
  Vibrance: 'Strengthens dull colours more than strong ones, so bright colours don’t go garish. Below zero mutes every colour.',
  Saturation: 'Every colour stronger or weaker by the same amount. All the way down is black and white.',
  Hue: 'Shifts the colour itself, for example orange towards red or towards yellow.',
  // Effects
  Texture: 'Brings out fine detail like hair and fabric, or smooths skin, without changing the light.',
  Clarity: 'Mid-tone punch that makes edges stand out. Down gives a soft, dreamy glow.',
  Dehaze: 'Cuts through haze and fog. Too much looks heavy; below zero adds a misty look.',
  Vignette: 'Darkens the corners to draw the eye in. Up lightens them instead.',
  Grain: 'Film-like grain over the photo.',
  Distortion: 'How much the lens’s bending is straightened. 100 is what the lens maker measured.',
  'Profile distortion': 'How much the lens’s bending is straightened. 100 is what the lens maker measured.',
  Vignetting: 'How much the lens’s dark corners are lifted. 100 is what the lens maker measured.',
  Sharpness: 'Crisper edges. Look at 100% before going far: too much shows as halos.',
  Noise: 'Smooths the speckle of high-ISO photos. Too much makes skin look waxy.',
  // Presets
  Amount: 'How strongly it is applied: 100% as made, less for a lighter touch, more to push it.',
  // Masks
  Feather: 'How soft the edge is. Higher fades the change in gently.',
  Flow: 'How much each stroke adds. Low builds up slowly over several strokes.',
  Density: 'The most one stroke lays down, however often it passes over the same place. Another stroke adds more.',
  Size: 'How big the brush is.',
  Refine: 'How close a colour must be to the one you picked to be included.',
  Darkest: 'The darkest part of the photo the mask takes in.',
  Lightest: 'The lightest part of the photo the mask takes in.',
  Smoothness: 'How gently the mask fades out beyond the range.',
  Strength: 'How much of the colour is laid over the masked part.',
  Luminance: 'The colour’s brightness: lighter or darker without changing the colour.',
  Blending: 'How far the change spreads into the colours next to it.',
  Balance: 'Whether the grading leans towards the shadows or the highlights.',
};

const MIXER: Record<string, string> = {
  hue: 'Shifts this colour towards its neighbours, for example orange towards red or yellow.',
  saturation: 'This colour stronger or weaker, and only this one.',
  luminance: 'This colour lighter or darker. Orange lifts skin; blue deepens a sky.',
};

/** The line for a slider by the name it shows, or null for one without. */
export function tipFor(label: string): string | null {
  const plain = label.trim();
  const own = TIPS[plain];
  if (own) return own;
  const mixer = /^\S+ (hue|saturation|luminance)$/i.exec(plain);
  if (mixer) return MIXER[mixer[1].toLowerCase()];
  // "Amount · Golden hour" and the like.
  const head = plain.split(' · ')[0];
  return TIPS[head] ?? null;
}
