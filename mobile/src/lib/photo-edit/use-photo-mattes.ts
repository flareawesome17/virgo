/**
 * What was found on this photo, for Subject, Sky, Background, People and
 * Object masks on the phone (Phase 6b, masking Phase 4), by matte name. The
 * phone has no model to find them: a computer saves what it finds
 * (photoEditsApi.saveMatte), and Virgo's server finds them when the phone
 * asks (photoEditsApi.find, boards 238–243). A copy from the computer's
 * Library has them on the phone already (offline/computer-shoots.ts), and a
 * photo only on the phone keeps its own (phone/phone-mattes.ts), so those
 * work with no signal.
 *
 * Kept here, not in the query cache: that cache is written to disk, and a
 * decoded picture can't be.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Skia } from '@shopify/react-native-skia';
import { photoEditsApi } from '@/src/api/endpoints/photoEdits';
import { isShootKey, shootMatte } from './offline/computer-shoots';
import { phoneMatte } from './phone/phone-mattes';
import type { MatteImage, MatteSet } from './skia-masks';

/** A matte's name: subject, sky, person, an area of people, or object-<8 hex>. */
type Model = string;

/** How long "no computer has found it" is believed before asking again. */
const NONE_FOR_MS = 60_000;
/** Photos whose answers are kept while the app is open. */
const KEPT = 12;

interface Known {
  at: number;
  answer: Promise<MatteImage | null>;
}

const known = new Map<string, Known>();
/** Bumped when something is found, so the open editor asks again. */
let foundCount = 0;
const listeners = new Set<() => void>();

function ask(photoKey: string, model: Model): Promise<MatteImage | null> {
  // The phone's own photos: what Virgo found is kept on the phone, or nothing yet.
  if (photoKey.startsWith('phone:')) {
    const here = phoneMatte(photoKey, model);
    return here ? fromPhone(photoKey, model, here) : Promise.resolve(null);
  }
  // A copy from the computer: what it found came down with the copy.
  const local = isShootKey(photoKey) ? shootMatte(photoKey, model) : null;
  if (local) return fromPhone(photoKey, model, local);
  const id = `${photoKey}|${model}`;
  const now = Date.now();
  const kept = known.get(id);
  if (kept) {
    known.delete(id);
    known.set(id, kept);
    return kept.answer.then((matte) => (matte || now - kept.at < NONE_FOR_MS ? matte : refresh()));
  }
  return refresh();

  function refresh(): Promise<MatteImage | null> {
    const answer = photoEditsApi.matte(photoKey, model).then((matte) => {
      if (!matte) return null;
      const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBase64(matte.png));
      if (!image) throw new Error('This phone could not read what the computer found.');
      return { id: `${model}:${matte.madeAt}`, image };
    });
    answer.catch(() => known.delete(id));
    known.set(id, { at: Date.now(), answer });
    while (known.size > KEPT * 2) known.delete(known.keys().next().value!);
    return answer;
  }
}

/** A matte kept on this phone with a copy from the computer, read once and kept while the app is open. */
function fromPhone(photoKey: string, model: Model, local: { file: { bytes(): Promise<Uint8Array> }; madeAt: string }): Promise<MatteImage | null> {
  const id = `here|${photoKey}|${model}|${local.madeAt}`;
  const kept = known.get(id);
  if (kept) return kept.answer;
  const answer = local.file.bytes().then((bytes) => {
    const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(bytes));
    if (!image) throw new Error('This phone could not read what the computer found.');
    return { id: `${model}:${local.madeAt}`, image };
  });
  answer.catch(() => known.delete(id));
  known.set(id, { at: Date.now(), answer });
  while (known.size > KEPT * 2) known.delete(known.keys().next().value!);
  return answer;
}

/**
 * Mattes Virgo's server just found (photoEditsApi.find): kept as answers, so
 * the editor draws them without asking for them again.
 */
export function rememberFound(photoKey: string, mattes: readonly { model: string; png: string; madeAt: string }[]): void {
  for (const matte of mattes) {
    const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBase64(matte.png));
    if (!image) continue;
    // A phone photo's are read from its own files from now on.
    if (!photoKey.startsWith('phone:')) {
      known.set(`${photoKey}|${matte.model}`, { at: Date.now(), answer: Promise.resolve({ id: `${matte.model}:${matte.madeAt}`, image }) });
    }
  }
  while (known.size > KEPT * 2) known.delete(known.keys().next().value!);
  foundCount += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** One matte, asked once and kept a while: for a save drawn away from the editor (offline/pending-saves). */
export function matteFor(photoKey: string, model: Model): Promise<MatteImage | null> {
  return ask(photoKey, model);
}

export interface PhotoMattes {
  mattes: MatteSet;
  /** Asked and answered: none yet for these, so the computer hasn't found them. */
  absent: Model[];
  /** Still being asked. */
  loading: boolean;
  /** The question failed (offline, say); `retry` asks again. */
  failed: boolean;
  retry: () => void;
}

/** The mattes `models` need for `photoKey`; each is asked once and kept. */
export function usePhotoMattes(photoKey: string, models: readonly Model[]): PhotoMattes {
  const wanted = useMemo(() => [...new Set(models)].sort(), [models.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const [answers, setAnswers] = useState<{ key: string; got: Partial<Record<Model, MatteImage | null>> }>({ key: photoKey, got: {} });
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const found = useSyncExternalStore(subscribe, () => foundCount);

  useEffect(() => {
    let gone = false;
    setFailed(false);
    for (const model of wanted) {
      ask(photoKey, model).then(
        (matte) => {
          if (gone) return;
          setAnswers((now) => ({ key: photoKey, got: { ...(now.key === photoKey ? now.got : {}), [model]: matte } }));
        },
        () => {
          if (!gone) setFailed(true);
        },
      );
    }
    return () => {
      gone = true;
    };
  }, [photoKey, wanted, tries, found]);

  const got = useMemo(() => (answers.key === photoKey ? answers.got : {}), [answers, photoKey]);
  const mattes = useMemo(() => {
    const set: MatteSet = {};
    for (const [model, matte] of Object.entries(got)) if (matte) set[model] = matte;
    return set;
  }, [got]);
  return {
    mattes,
    absent: wanted.filter((model) => got[model] === null),
    loading: !failed && wanted.some((model) => got[model] === undefined),
    failed,
    retry: () => setTries((n) => n + 1),
  };
}
