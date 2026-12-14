import { Directory, File, Paths } from 'expo-file-system';
import { request } from '@/src/api/client';
import { nameFor } from '../offline/names';
import { phoneMark, phoneMarksOwner, setPhoneMark } from './phone-marks';
import { assetIdOf, phoneJpeg } from './phone-photos';

/**
 * Masks Virgo's server found on a photo that is only on this phone (board
 * 242). The phone sends a small copy, 1024 px across; the server finds the
 * subject, sky, people or an object in it and sends the outline back,
 * keeping nothing. The outline is kept here, beside the photo's edit, so the
 * mask draws with no signal from then on.
 */

/** The copy's long edge: the matte comes back at most this size anyway. */
const COPY_EDGE = 1024;
/** Object outlines kept a photo, as Virgo keeps an album photo's. */
const MAX_OBJECTS = 16;

interface Found {
  model: string;
  width: number;
  height: number;
  /** Base64 of a greyscale PNG. */
  png: string;
}

function folder(assetId: string): Directory | null {
  const owner = phoneMarksOwner();
  return owner ? new Directory(Paths.document, 'phone-edits', nameFor(owner), 'mattes', nameFor(assetId)) : null;
}

const fileName = (model: string) => `${model.replace(/[^a-z0-9-]/g, '')}.png`;

/** A matte found for one of the phone's photos, if this phone has it. */
export function phoneMatte(photoKey: string, model: string): { file: File; madeAt: string } | null {
  const id = assetIdOf(photoKey);
  const madeAt = phoneMark(id)?.mattes?.[model];
  const dir = folder(id);
  if (!madeAt || !dir) return null;
  const file = new File(dir, fileName(model));
  return file.exists ? { file, madeAt } : null;
}

/**
 * Finds `model` on a phone photo with Virgo's server and keeps the answer:
 * the subject or sky, people and each area of them, or the object in `box`.
 */
export async function findOnPhonePhoto(
  photoKey: string,
  model: 'subject' | 'sky' | 'people' | 'object',
  box: readonly number[] | undefined,
  signal?: AbortSignal,
): Promise<(Found & { madeAt: string })[]> {
  const id = assetIdOf(photoKey);
  const copy = await phoneJpeg(id, COPY_EDGE, 0.85);
  if (signal?.aborted) throw new Error('Cancelled');
  const answer = await request<{ mattes: Found[] }>('POST', '/photo-edits/find-local', {
    query: { model, ...(box ? { box: box.join(',') } : {}) },
    raw: { data: copy.bytes, type: 'image/jpeg' },
    signal,
    timeoutMs: 120_000,
  });
  const dir = folder(id);
  if (!dir) throw new Error('Sign in again to keep this mask.');
  dir.create({ intermediates: true, idempotent: true });
  const madeAt = new Date().toISOString();
  const kept = { ...(phoneMark(id)?.mattes ?? {}) };
  for (const matte of answer.mattes) {
    new File(dir, fileName(matte.model)).write(matte.png, { encoding: 'base64' });
    kept[matte.model] = madeAt;
  }
  const objects = Object.entries(kept)
    .filter(([name]) => name.startsWith('object-'))
    .sort((a, b) => b[1].localeCompare(a[1]));
  for (const [name] of objects.slice(MAX_OBJECTS)) {
    delete kept[name];
    try {
      new File(dir, fileName(name)).delete();
    } catch {
      // Already gone.
    }
  }
  setPhoneMark(id, { mattes: kept });
  return answer.mattes.map((matte) => ({ ...matte, madeAt }));
}
