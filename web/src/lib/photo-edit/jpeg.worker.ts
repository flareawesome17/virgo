/// <reference lib="webworker" />
/**
 * Turns finished pixels into a JPEG away from the page: drawing 24 megapixels
 * into a canvas holds whatever thread does it for a tenth of a second or more,
 * and Send and Export do it for photo after photo while someone goes on working.
 */

export interface JpegJob {
  id: number;
  width: number;
  height: number;
  pixels: ArrayBuffer;
  quality: number;
}

export type JpegReply = { id: number; ok: true; jpeg: ArrayBuffer } | { id: number; ok: false; message: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = async (event: MessageEvent<JpegJob>) => {
  const { id, width, height, pixels, quality } = event.data;
  try {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This computer could not make the JPEG.');
    context.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    canvas.width = 0;
    canvas.height = 0;
    const jpeg = await blob.arrayBuffer();
    scope.postMessage({ id, ok: true, jpeg } satisfies JpegReply, [jpeg]);
  } catch (err) {
    scope.postMessage({ id, ok: false, message: err instanceof Error ? err.message : 'This computer could not make the JPEG.' } satisfies JpegReply);
  }
};
