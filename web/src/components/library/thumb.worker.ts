/**
 * Makes one grid thumbnail: fetches a photo's embedded preview from the app's
 * local server, shrinks it with the browser's own decoder (createImageBitmap
 * with a resize, which never holds the full 24-megapixel image as pixels on
 * this thread), and sends the small JPEG back to be kept.
 *
 * The preview already carries its orientation (oriented-jpeg.ts), and
 * createImageBitmap applies it, so the thumbnail comes out the right way up.
 */
export interface ThumbJob {
  id: number;
  v: number;
  /** The preview's size the right way up, to keep its shape. */
  width: number;
  height: number;
}

export type ThumbResult = { id: number; ok: true } | { id: number; ok: false; reason: string };

const LONG_EDGE = 480;

self.onmessage = async (event: MessageEvent<ThumbJob>) => {
  const job = event.data;
  try {
    const response = await fetch(`/desktop-library/preview/${job.id}?v=${job.v}`);
    if (!response.ok) throw new Error(`preview ${response.status}`);
    const blob = await response.blob();
    const landscape = job.width >= job.height;
    const bitmap = await createImageBitmap(
      blob,
      landscape ? { resizeWidth: LONG_EDGE, resizeQuality: 'medium' } : { resizeHeight: LONG_EDGE, resizeQuality: 'medium' },
    );
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    bitmap.close();
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
    const saved = await fetch(`/desktop-library/thumb/${job.id}`, {
      method: 'PUT',
      headers: { 'X-Virgo-Library': '1' },
      body: jpeg,
    });
    if (!saved.ok) throw new Error(`save ${saved.status}`);
    self.postMessage({ id: job.id, ok: true } satisfies ThumbResult);
  } catch (err) {
    self.postMessage({ id: job.id, ok: false, reason: err instanceof Error ? err.message : String(err) } satisfies ThumbResult);
  }
};
