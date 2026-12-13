/**
 * What a computer found on this photo, for Subject, Sky, Background, People
 * and Object masks on the phone (Phase 6b, masking Phase 4), by matte name. The phone has no model to find
 * them; the computer saves what it finds (photoEditsApi.saveMatte).
 *
 * Kept here, not in the query cache: that cache is written to disk, and a
 * decoded picture can't be.
 */
import { useEffect, useMemo, useState } from 'react';
import { Skia } from '@shopify/react-native-skia';
import { photoEditsApi } from '@/src/api/endpoints/photoEdits';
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

function ask(photoKey: string, model: Model): Promise<MatteImage | null> {
  // The phone's own photos have no computer to find them.
  if (photoKey.startsWith('phone:')) return Promise.resolve(null);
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
  }, [photoKey, wanted, tries]);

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
