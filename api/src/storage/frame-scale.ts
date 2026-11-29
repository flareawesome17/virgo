/**
 * ffmpeg `scale` filters that take their shape from the picture being
 * decoded, never from a size worked out beforehand.
 *
 * Every film copy used to be scaled to an exact width and height computed
 * from `width_px` and `height_px`. Those come from ffprobe, and ffprobe can be
 * read wrong: an iPhone's Dolby Vision film lists a "DOVI configuration
 * record" before the display matrix that holds its rotation, so a portrait
 * clip once read as 1920x1080 landscape. ffmpeg still turned the frames
 * upright as it decoded them (1080x1920) and then squeezed them into the
 * 1280x720 box it was given — a portrait clip played as a landscape one,
 * stretched sideways.
 *
 * In these filters `iw` and `ih` are the frame's own size after that
 * rotation, so the copy keeps the picture's proportions whatever the stored
 * size says. Both sides are rounded to even numbers, because libx264 with
 * yuv420p fails an odd one rather than rounding it, and never fall below 2.
 *
 * The values are quoted for the filtergraph: the commas inside them would
 * otherwise end the filter.
 */
function scaleBy(factor: string): string {
  const side = (input: 'iw' | 'ih') => `max(2,round(${input}*${factor}/2)*2)`;
  return `scale=w='${side('iw')}':h='${side('ih')}'`;
}

/** The long edge brought down to `edge`; a smaller picture keeps its size. */
export function scaleLongEdge(edge: number): string {
  return scaleBy(`min(1,${edge}/max(iw,ih))`);
}

/** The short edge brought down to `edge`; a smaller picture keeps its size. */
export function scaleShortEdge(edge: number): string {
  return scaleBy(`min(1,${edge}/min(iw,ih))`);
}
