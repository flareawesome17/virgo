/**
 * Save to Photos (board 225, worded by board 317): a new edited copy of each
 * phone photo goes into Photos, full size or 2048, drawn on the phone with no
 * internet; the originals stay as they are. Used by the Photo editor tab for
 * one photo or many, and by the editor's Save for a phone photo. It used to
 * promise "beside the original", which Photos doesn't do: the copy lands at
 * the photo's date. A toast says it worked, and Cancel stops a long one.
 *
 * When only some went, the button saves the others (board 387): it was all of
 * them again, and those that had worked were in Photos twice.
 */
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, TextButton } from '@/components/Button';
import { PickRow } from '@/components/PickRow';
import { SheetHeader } from '@/components/SheetHeader';
import { canSaveToPhotos } from '@/src/lib/photo-permission';
import { errorLine } from '@/src/lib/say-error';
import { toast } from '@/src/lib/toast';
import type { ExportOptions, ExportResult, ExportSize } from '@/src/lib/photo-edit/phone/phone-export';

export function ExportSheet({
  visible,
  count,
  onClose,
  onSaved,
  onLeft,
  run,
}: {
  visible: boolean;
  count: number;
  onClose: () => void;
  /** Every photo went, or the others are being left. Closing without that leaves what was chosen chosen. */
  onSaved?: () => void;
  /** Closed with some saved and these not: what is still worth choosing. */
  onLeft?: (ids: string[]) => void;
  /**
   * Saves, telling how far it has got: photos done, and the current one's
   * share. Stops before saving another once `signal` is aborted. With `only`,
   * just those: the ones left from the time before.
   */
  run: (
    options: ExportOptions,
    onProgress: (done: number, share: number) => void,
    signal: AbortSignal,
    only: ReadonlySet<string> | null,
  ) => Promise<ExportResult>;
}) {
  const [size, setSize] = useState<ExportSize>('full');
  const [details, setDetails] = useState(true);
  const [place, setPlace] = useState(false);
  const [progress, setProgress] = useState<{ done: number; share: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = progress !== null;
  const what = count === 1 ? 'the photo' : `${count} photos`;
  const abort = useRef<AbortController | null>(null);
  /** The photos not saved yet, once some have been. */
  const [left, setLeft] = useState<readonly string[] | null>(null);
  const leaving = useRef(false);
  /** How many this time: all of them, or the ones left. */
  const going = left?.length ?? count;
  // What went wrong last time was about other photos.
  useEffect(() => {
    if (visible) {
      setProblem(null);
      setLeft(null);
      leaving.current = false;
    }
  }, [visible]);

  const start = async () => {
    if (!(await canSaveToPhotos('the edited photos'))) return;
    setProblem(null);
    setProgress({ done: 0, share: 0 });
    const controller = new AbortController();
    abort.current = controller;
    try {
      const result = await run(
        { size, details, place: details && place },
        (done, share) => setProgress({ done, share }),
        controller.signal,
        left && new Set(left),
      );
      const saved = count - result.left.length;
      if (saved > 0 && result.left.length) setLeft(result.left);
      if (controller.signal.aborted) {
        if (saved > 0) toast({ text: `Stopped. ${saved} of ${count} saved to Photos.`, icon: 'none' });
        onClose();
      } else if (result.left.length) {
        setProblem(`${count === 1 ? '' : `${saved} of ${count} saved. `}${result.problems.slice(0, 3).join(' ')}`);
      } else {
        toast({ text: count === 1 ? 'Saved to Photos' : `${count} photos saved to Photos` });
        onSaved?.();
        onClose();
      }
    } catch (error) {
      setProblem(errorLine(error));
    } finally {
      abort.current = null;
      setProgress(null);
    }
  };

  const label = progress
    ? going === 1
      ? `Saving ${Math.round(progress.share * 100)}%`
      : `Saving ${Math.min(progress.done + 1, going)} of ${going}`
    : null;

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      dismissible={!busy}
      // Not before: the sheet's own count would change as it slid away.
      onClosed={() => {
        if (left && !leaving.current) onLeft?.([...left]);
      }}
    >
      <SheetHeader
        title={count === 1 ? 'Save to Photos' : `Save ${count} photos to Photos`}
        note={`${
          count === 1
            ? 'A new edited copy goes into your Photos. The original stays as it is.'
            : 'New edited copies go into your Photos. The originals stay as they are.'
        } Works with no internet.`}
      />
      <View style={{ paddingHorizontal: 13, paddingBottom: 12 }}>
        <View accessibilityRole="radiogroup" className="gap-1">
          <PickRow bare className="px-2" title="Full size" note="JPEG, best quality" on={size === 'full'} locked={busy} onPress={() => setSize('full')} />
          <PickRow
            bare
            className="px-2"
            title="2048 px"
            note={`For sharing and social · about 1 MB${count === 1 ? '' : ' each'}`}
            on={size === '2048'}
            locked={busy}
            onPress={() => setSize('2048')}
          />
        </View>
        <PickRow
          bare
          className="px-2"
          many
          title="Keep the camera details"
          note="Date, camera and lens; place only if you turn it on"
          on={details}
          locked={busy}
          onPress={() => setDetails((on) => !on)}
        />
        <PickRow bare className="px-2" many title="Include where it was taken" on={details && place} disabled={!details} locked={busy} onPress={() => setPlace((on) => !on)} />
        <View className="px-2 pt-2">
          {problem && <Text className="text-destructive text-meta pb-2">{problem}</Text>}
          <Button
            size="lg"
            label={left ? (left.length === 1 ? 'Save the other one' : `Save the other ${left.length}`) : 'Save to Photos'}
            busy={busy && label}
            disabled={count === 0}
            onPress={() => void start()}
            accessibilityLabel={left ? undefined : `Save ${what} to Photos`}
          />
          {busy ? (
            <TextButton
              tone="quiet"
              label={going === 1 ? 'Cancel' : 'Stop after this photo'}
              onPress={() => abort.current?.abort()}
              accessibilityLabel={going === 1 ? 'Cancel saving' : 'Stop after this photo'}
            />
          ) : left ? (
            <TextButton
              tone="quiet"
              label={left.length === 1 ? 'Leave it' : 'Leave them'}
              onPress={() => {
                leaving.current = true;
                onSaved?.();
                onClose();
              }}
            />
          ) : null}
        </View>
      </View>
    </BottomSheet>
  );
}
