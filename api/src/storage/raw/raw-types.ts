/**
 * Camera RAW files, which albums take as they are (photo editor, Phase 5b).
 *
 * By content type, with the extension a stored key gets. Browsers report a
 * RAW as any of several vendor types, as octet-stream or as nothing, so the
 * clients name the type from the file's extension before they ask for a
 * ticket. Keep in step with web/src/lib/photo-edit/raw.ts and the phone's
 * UPLOADABLE_CONTENT_TYPES.
 *
 * Nothing here draws a RAW in a browser: the grid, the viewer and client
 * links show the copies made from the JPEG the camera stores inside it (see
 * raw-preview.ts), and the desktop editor develops the sensor data itself.
 */
export const RAW_EXTENSION_BY_CONTENT_TYPE = {
  'image/x-adobe-dng': 'dng',
  'image/x-canon-cr2': 'cr2',
  'image/x-canon-cr3': 'cr3',
  'image/x-nikon-nef': 'nef',
  'image/x-nikon-nrw': 'nrw',
  'image/x-sony-arw': 'arw',
  'image/x-fuji-raf': 'raf',
  'image/x-olympus-orf': 'orf',
  'image/x-panasonic-rw2': 'rw2',
  'image/x-pentax-pef': 'pef',
  'image/x-samsung-srw': 'srw',
  'image/x-leica-rwl': 'rwl',
  'image/x-hasselblad-3fr': '3fr',
  'image/x-phaseone-iiq': 'iiq',
} as const;

export type RawContentType = keyof typeof RAW_EXTENSION_BY_CONTENT_TYPE;

export const RAW_CONTENT_TYPES = Object.keys(RAW_EXTENSION_BY_CONTENT_TYPE) as RawContentType[];

const RAW_SET: ReadonlySet<string> = new Set(RAW_CONTENT_TYPES);

export function isRawType(contentType: string | null | undefined): boolean {
  return !!contentType && RAW_SET.has(contentType.toLowerCase());
}
