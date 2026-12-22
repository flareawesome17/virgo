/**
 * How large a file the album uploader takes, by type.
 *
 * Mirrors MAX_VIDEO_BYTES and MULTIPART_MAX_BYTES in
 * api/src/storage/storage.config.ts. Duplicated rather than fetched because it
 * is needed the moment a file is picked, before any request, and a picker that
 * has to ask the server cannot answer offline.
 *
 * The picker used to hold every file to MAX_UPLOAD_BYTES, 500 MB, which is
 * only the largest single PUT. Anything from 100 MB goes up in parts, to these
 * ceilings, so a 1 GB film was refused here although the API would have taken
 * it.
 */

const GIB = 1024 * 1024 * 1024;

/** A film: 50 GB. */
export const MAX_VIDEO_BYTES = 50 * GIB;

/** Everything else (photos, RAWs, sound, PDFs): 10 GB. */
export const MAX_FILE_BYTES = 10 * GIB;

export function maxUploadBytesFor(mimeType: string | null | undefined): number {
  return (mimeType ?? '').toLowerCase().startsWith('video/') ? MAX_VIDEO_BYTES : MAX_FILE_BYTES;
}

export function isTooLarge(item: { mimeType: string; sizeBytes: number }): boolean {
  return item.sizeBytes > maxUploadBytesFor(item.mimeType);
}

/** The line above a list of files left out for their size. */
export function tooLargeHeading(items: { mimeType: string }[]): string {
  const films = items.some((item) => maxUploadBytesFor(item.mimeType) === MAX_VIDEO_BYTES);
  const others = items.some((item) => maxUploadBytesFor(item.mimeType) !== MAX_VIDEO_BYTES);
  if (films && others) return 'Too large (videos up to 50 GB, other files up to 10 GB):';
  return films ? 'Over the 50 GB limit for a video:' : 'Over the 10 GB limit:';
}
