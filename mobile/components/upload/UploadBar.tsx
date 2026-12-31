import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CheckIcon, ChevronUpIcon, CloudOffIcon, XIcon } from 'lucide-react-native';
import { Button, IconButton } from '@/components/Button';
import { SectionHeading } from '@/components/SectionHeading';
import { UploadThumb } from '@/components/upload/UploadThumb';
import { uploadProblem } from '@/components/upload/upload-problem';
import { useTheme } from '@/src/hooks';
import { useKeyboardUp } from '@/src/lib/keyboard';
import { uploadsSheet } from '@/src/lib/uploads-sheet';
import { isWaitingForConnection, useUploadQueue, type UploadTask } from '@/src/providers/UploadProvider';
import { PALETTES, SCRIM } from '@/theme';
import { sizeText } from '@/src/lib/size-text';

/**
 * The bar floats over photographs, so it is dark in both themes, in white and
 * in the dark theme's own colours: the ones made to be read on a dark ground.
 */
const INK = PALETTES.dark.actionForeground;
const ACCENT = PALETTES.dark.primary;
const DONE = PALETTES.dark.success;

/** How long "27 uploaded" stays before the bar goes. */
const DONE_HOLD_MS = 2800;

type Phase = 'preparing' | 'uploading' | 'waiting' | 'failed' | 'done';

/** This album's share of the queue, and where it has got to. */
function useAlbumUploads(albumId: string) {
  const { tasks, retry, remove } = useUploadQueue();
  const mine = tasks.filter((task) => task.albumId === albumId);
  const running = mine.filter((task) => task.status === 'queued' || task.status === 'uploading');
  const failed = mine.filter((task) => task.status === 'failed');
  const done = mine.filter((task) => task.status === 'done').length;
  return { mine, running, failed, done, retry, remove };
}

/**
 * The bar an album shows while files are going into it, and for a moment
 * after: what is uploading, how far along, and a way into the list.
 *
 * Only here, in the album the files are for. Everywhere else, and here too
 * while the keyboard is up or files are being selected, the same thing is the
 * small ring that floats and can be dragged out of the way (UploadRing): a bar
 * across the bottom of a chat sits on the message box for as long as the
 * upload runs, which is why the ring was made. It tells the ring when it is on
 * screen, so there is never both.
 */
export function UploadBar({
  albumId,
  albumName,
  hidden,
  preparing = 0,
}: {
  albumId: string;
  albumName: string;
  /** Files just chosen and still being checked (useUploadPicker), before the queue has them. */
  preparing?: number;
  /** The album has something else along its bottom: the selection's bar. */
  hidden?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { isDark } = useTheme();
  const keyboardUp = useKeyboardUp();
  const { mine, running, failed, done, retry } = useAlbumUploads(albumId);

  // "27 uploaded", briefly, when a batch into this album ends clean.
  const [justDone, setJustDone] = useState(0);
  const wasRunning = useRef(false);
  useEffect(() => {
    if (running.length > 0) {
      wasRunning.current = true;
      setJustDone(0);
      return;
    }
    if (!wasRunning.current) return;
    wasRunning.current = false;
    if (failed.length === 0 && done > 0) setJustDone(done);
  }, [running.length, failed.length, done]);
  useEffect(() => {
    if (justDone === 0) return;
    const timer = setTimeout(() => setJustDone(0), DONE_HOLD_MS);
    return () => clearTimeout(timer);
  }, [justDone]);

  // Put away by hand: it stays away until something about the failures changes.
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const failedCount = failed.length;
  useEffect(() => {
    if (dismissedAt !== null && dismissedAt !== failedCount) setDismissedAt(null);
  }, [failedCount, dismissedAt]);

  // Everything left is waiting for the network: nothing is moving, so the
  // bar says that instead of spinning over a byte count that never changes.
  const waiting = running.length > 0 && running.every(isWaitingForConnection);
  const phase: Phase | null =
    preparing > 0 && running.length === 0
      ? 'preparing'
      : running.length > 0 ? (waiting ? 'waiting' : 'uploading') : failedCount > 0 && dismissedAt === null ? 'failed' : justDone > 0 ? 'done' : null;
  const showing = phase !== null && !hidden && !keyboardUp;

  useEffect(() => {
    uploadsSheet.setBarShowing(showing);
    return () => uploadsSheet.setBarShowing(false);
  }, [showing]);

  if (!showing || !phase) return null;

  const total = mine.length;
  const totalBytes = mine.reduce((sum, task) => sum + task.sizeBytes, 0);
  const sentBytes = mine.reduce((sum, task) => sum + task.sizeBytes * (task.status === 'done' ? 1 : task.progress), 0);
  const fraction = totalBytes > 0 ? Math.min(sentBytes / totalBytes, 1) : 0;

  const title =
    phase === 'preparing'
      ? `Preparing ${preparing} ${preparing === 1 ? 'file' : 'files'}…`
      : phase === 'uploading'
      ? `Uploading ${Math.min(done + 1, total)} of ${total}`
      : phase === 'waiting'
        ? 'Waiting for a connection'
        : phase === 'failed'
          ? done > 0
            ? `${done} uploaded, ${failedCount} didn’t`
            : `${failedCount} didn’t upload`
          : `${justDone} uploaded to ${albumName}`;
  const detail =
    phase === 'preparing'
      ? 'Checking sizes and what’s already in the album'
      : phase === 'uploading'
      ? `${sizeText(sentBytes)} of ${sizeText(totalBytes)}`
      : phase === 'waiting'
        ? `${running.length} left · they carry on when you’re back online`
        : phase === 'failed'
          ? uploadProblem(failed[0])
          : null;

  return (
    <View
      pointerEvents="box-none"
      className="absolute left-0 right-0 px-5"
      style={{ bottom: Math.max(insets.bottom, 8) + 4 }}
    >
      {/* The buttons beside the part that opens the list, not inside it: a
          button in a button is one a screen reader cannot reach. */}
      <View
        className="min-h-[60px] rounded-[20px] bg-scrim border border-white/10 overflow-hidden flex-row items-center pr-1.5"
        style={{
          shadowColor: SCRIM,
          shadowOpacity: isDark ? 0.5 : 0.25,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 6 },
          elevation: 8,
        }}
      >
        <Pressable
          onPress={uploadsSheet.open}
          // Nothing is in the queue yet, so there is nothing for the sheet to show.
          disabled={phase === 'preparing'}
          accessibilityRole="button"
          accessibilityLabel={[title, detail].filter(Boolean).join('. ')}
          accessibilityHint="Opens the uploads"
          accessibilityLiveRegion="polite"
          className="flex-1 min-w-0 min-h-[60px] flex-row items-center gap-3 pl-3.5 active:opacity-60"
        >
          {phase === 'uploading' || phase === 'preparing' ? (
            <ActivityIndicator size="small" color={ACCENT} />
          ) : phase === 'waiting' ? (
            <CloudOffIcon size={22} color={ACCENT} />
          ) : phase === 'failed' ? (
            <View className="w-[30px] h-[30px] rounded-full bg-destructive-solid items-center justify-center">
              <Text className="text-destructive-foreground text-control font-bold">!</Text>
            </View>
          ) : (
            <View className="w-[30px] h-[30px] rounded-full items-center justify-center" style={{ backgroundColor: DONE }}>
              <CheckIcon size={16} color={SCRIM} strokeWidth={3} />
            </View>
          )}
          <View className="flex-1 min-w-0 py-2.5">
            <Text className="text-white text-body font-semibold" numberOfLines={1}>
              {title}
            </Text>
            {detail ? (
              <Text className="text-white/70 text-meta" numberOfLines={1} style={{ fontVariant: ['tabular-nums'] }}>
                {detail}
              </Text>
            ) : null}
          </View>
          {phase === 'uploading' || phase === 'waiting' ? (
            <View className="w-[44px] h-[44px] items-center justify-center">
              <ChevronUpIcon size={20} color={INK} />
            </View>
          ) : null}
        </Pressable>
        {phase === 'failed' ? (
          <>
            <Button
              size="sm"
              label="Retry"
              accessibilityLabel={failedCount === 1 ? 'Retry' : `Retry all ${failedCount}`}
              onPress={() => failed.forEach((task) => retry(task.id))}
              className="ml-2"
            />
            <IconButton icon={XIcon} color={INK} label="Put this away" onPress={() => setDismissedAt(failedCount)} />
          </>
        ) : null}
        {phase === 'uploading' || phase === 'waiting' ? (
          <View pointerEvents="none" className="absolute left-0 right-0 bottom-0 h-[3px]">
            <View className="h-full" style={{ width: `${Math.round(fraction * 100)}%`, backgroundColor: ACCENT }} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** How many of the files on their way are drawn before "+N". */
const SHOWN = 9;

/**
 * The files on their way into this album, at the top of its grid, as the
 * pictures they are: sending, waiting, or failed.
 *
 * Once a file has arrived it is the album's, and shows in the grid below like
 * any other; these are only the ones that are not there yet.
 */
export function PendingUploads({ albumId, tile }: { albumId: string; tile: number }) {
  const { running, failed, mine, done } = useAlbumUploads(albumId);
  // The one sending first, then failures, then what is waiting.
  const pending: UploadTask[] = [
    ...running.filter((task) => task.status === 'uploading'),
    ...failed,
    ...running.filter((task) => task.status === 'queued'),
  ];
  if (pending.length === 0) return null;
  const shown = pending.slice(0, SHOWN);
  const more = pending.length - shown.length;

  return (
    <View>
      <SectionHeading
        className="px-5 pt-4 pb-2.5"
        right={
          <Text className="text-muted-foreground text-meta">
            {running.length > 0 ? `${done} of ${mine.length}` : `${failed.length}`}
          </Text>
        }
      >
        {running.length > 0 ? 'Uploading now' : 'Didn’t upload'}
      </SectionHeading>
      <View className="flex-row flex-wrap" style={{ gap: 2 }}>
        {shown.map((task, at) => {
          const last = at === shown.length - 1 && more > 0;
          return (
            <Pressable
              key={task.id}
              onPress={uploadsSheet.open}
              accessibilityRole="button"
              accessibilityLabel={`${task.name}, ${
                task.status === 'failed'
                  ? 'did not upload'
                  : task.status === 'uploading'
                    ? `${Math.round(task.progress * 100)} percent`
                    : 'waiting'
              }`}
              style={{ width: tile, height: tile }}
              className="bg-muted overflow-hidden active:opacity-60"
            >
              <UploadThumb task={task} />
              {task.status === 'uploading' ? (
                <>
                  <View className="absolute inset-0 bg-scrim/40" />
                  <View className="absolute left-2 right-2 bottom-2 h-1 rounded-full bg-white/40 overflow-hidden">
                    <View className="h-full rounded-full bg-white" style={{ width: `${Math.round(Math.min(task.progress, 1) * 100)}%` }} />
                  </View>
                </>
              ) : task.status === 'failed' ? (
                <>
                  <View className="absolute inset-0 bg-destructive/30" />
                  <View className="absolute right-1.5 top-1.5 w-[22px] h-[22px] rounded-full bg-destructive-solid border-2 border-background items-center justify-center">
                    <Text className="text-destructive-foreground text-meta font-bold">!</Text>
                  </View>
                </>
              ) : (
                <View className="absolute inset-0 bg-scrim/55" />
              )}
              {last ? (
                <View className="absolute inset-0 bg-scrim/60 items-center justify-center">
                  <Text className="text-white text-heading font-bold">+{more}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
