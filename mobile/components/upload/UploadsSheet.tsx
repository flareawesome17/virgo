import { memo, useCallback, useMemo } from 'react';
import { FlatList, Text, View, useWindowDimensions, type ListRenderItem } from 'react-native';
import { CheckIcon, XIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, IconButton, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { SheetHeader } from '@/components/SheetHeader';
import { uploadProblem } from '@/components/upload/upload-problem';
import { UploadThumb } from '@/components/upload/UploadThumb';
import { PAGE_MARGIN } from '@/src/lib/layout';
import { uploadsSheet, useUploadsSheetOpen } from '@/src/lib/uploads-sheet';
import { isWaitingForConnection, useUploadQueue, type UploadTask } from '@/src/providers/UploadProvider';
import { sizeText } from '@/src/lib/size-text';

cssInterop(CheckIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/** What is going first, then what failed, then what is waiting, then what is done. */
const ORDER = { uploading: 0, failed: 1, queued: 2, done: 3 } as const;

/**
 * Every file that is on its way up, and what it is doing.
 *
 * One sheet, mounted once over the whole app, opened by the floating ring and
 * by the bar an album shows. It was a screen of its own, reached only from the
 * ring; a file that failed in an album was looked up by leaving the album.
 *
 * Anything not finished can be removed — a file already sending is stopped —
 * and a failure can be tried again, with its reason in full: it is usually
 * something the person can fix (no space left, a file that has gone).
 *
 * A list, not a scroll view: a batch of 294 drew 294 rows at once, each with
 * its photograph, and drew them all again for every step of every bar. Only
 * the rows on screen exist now, and a row redraws only when its own file
 * moves.
 */
export function UploadsSheet() {
  const visible = useUploadsSheetOpen();
  const { height } = useWindowDimensions();
  const { tasks, active, overall, retry, remove, clearFinished } = useUploadQueue();
  const question = useConfirm();

  const summary = useMemo(() => {
    let done = 0;
    let totalBytes = 0;
    let sentBytes = 0;
    const failed: UploadTask[] = [];
    const running: UploadTask[] = [];
    for (const task of tasks) {
      totalBytes += task.sizeBytes;
      sentBytes += task.sizeBytes * (task.status === 'done' ? 1 : task.progress);
      if (task.status === 'done') done += 1;
      else if (task.status === 'failed') failed.push(task);
      else running.push(task);
    }
    // Stable, so files of one kind keep the order they were picked in.
    const sorted = [...tasks].sort((a, b) => ORDER[a.status] - ORDER[b.status]);
    return { done, totalBytes, sentBytes, failed, running, sorted };
  }, [tasks]);
  const { done, totalBytes, sentBytes, failed, running, sorted } = summary;

  const title = active
    ? `Uploading ${Math.min(done + 1, tasks.length)} of ${tasks.length}`
    : failed.length > 0
      ? `${failed.length} didn’t upload`
      : tasks.length > 0
        ? `${done} uploaded`
        : 'Nothing uploading';

  const renderItem = useCallback<ListRenderItem<UploadTask>>(
    ({ item, index }) => <Row task={item} first={index === 0} onRetry={retry} onRemove={remove} />,
    [retry, remove],
  );

  return (
    <BottomSheet visible={visible} onClose={uploadsSheet.close}>
      <View accessibilityLiveRegion="polite">
        <SheetHeader
          title={title}
          right={
            running.length > 1 ? (
              // A batch could only be stopped one file at a time.
              <TextButton
                tone="danger"
                icon={null}
                label="Stop all"
                onPress={() =>
                  question.ask({
                    title: 'Stop these uploads?',
                    message: 'Files already uploaded stay in the album.',
                    cancelLabel: 'Keep going',
                    confirmLabel: 'Stop all',
                    busyLabel: 'Stopping…',
                    onConfirm: () => running.forEach((task) => remove(task.id)),
                  })
                }
                className="px-2"
              />
            ) : failed.length > 1 ? (
              <Button
                size="sm"
                label="Retry all"
                onPress={() => failed.forEach((task) => retry(task.id))}
                className="mr-2"
              />
            ) : done > 0 && !active ? (
              <TextButton tone="quiet" label="Clear" onPress={clearFinished} className="px-2" />
            ) : undefined
          }
        />
      </View>

      <View className="px-5">
        {tasks.length > 0 && (
          <>
            <View className="mb-2 h-1.5 rounded-full bg-muted overflow-hidden">
              <View
                className={`h-full rounded-full ${active ? 'bg-primary' : failed.length > 0 ? 'bg-destructive' : 'bg-success'}`}
                style={{ width: `${Math.round(Math.min(active ? overall : 1, 1) * 100)}%` }}
              />
            </View>
            <Text className="text-muted-foreground text-meta">
              {active
                ? `${sizeText(sentBytes)} of ${sizeText(totalBytes)}. It carries on if you leave.`
                : failed.length > 0
                  ? 'The rest are in their albums.'
                  : 'They are in their albums now.'}
            </Text>
          </>
        )}
      </View>

      <FlatList
        data={sorted}
        keyExtractor={keyOf}
        renderItem={renderItem}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={5}
        style={{ maxHeight: Math.round(height * 0.5) }}
        alwaysBounceVertical={false}
        contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: 6, paddingBottom: 12 }}
        ListEmptyComponent={
          <Text className="text-muted-foreground text-meta py-6">
            Files you add to an album show here while they upload.
          </Text>
        }
      />
      {/* Inside the sheet, so it opens over it. */}
      {question.element}
    </BottomSheet>
  );
}

function keyOf(task: UploadTask): string {
  return task.id;
}

/**
 * One file. Redrawn only when its own task changes: the queue keeps the same
 * object for every file that did not move, and the handlers never change.
 */
const Row = memo(function Row({
  task,
  first,
  onRetry,
  onRemove,
}: {
  task: UploadTask;
  first: boolean;
  onRetry: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const failed = task.status === 'failed';
  const going = task.status === 'uploading';
  return (
    <View className={`min-h-[60px] flex-row items-center gap-3 py-2 ${first ? '' : 'border-t border-border/40'}`}>
      <View className="w-11 h-11 rounded-xl overflow-hidden bg-muted">
        <UploadThumb task={task} glyph={18} />
        {failed ? <View className="absolute inset-0 bg-destructive/25" /> : null}
      </View>
      <View className="flex-1 min-w-0">
        <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
          {task.name}
        </Text>
        <Text
          className={`text-meta ${failed ? 'text-destructive' : 'text-muted-foreground'}`}
          numberOfLines={failed ? 3 : 1}
        >
          {failed
            ? uploadProblem(task)
            : task.status === 'done'
              ? 'Uploaded'
              : isWaitingForConnection(task)
                ? `Waiting for a connection · ${sizeText(task.sizeBytes)}`
                : task.status === 'queued'
                  ? `Waiting · ${sizeText(task.sizeBytes)}`
                  : sizeText(task.sizeBytes)}
        </Text>
        {going ? (
          <View className="mt-1.5 h-1 rounded-full bg-muted overflow-hidden">
            <View className="h-full rounded-full bg-primary" style={{ width: `${Math.round(Math.min(task.progress, 1) * 100)}%` }} />
          </View>
        ) : null}
      </View>

      {task.status === 'done' ? (
        <CheckIcon size={18} className="text-success" strokeWidth={2.6} />
      ) : (
        <View className="flex-row items-center">
          {going ? (
            <Text className="text-secondary-foreground text-meta font-semibold" style={{ fontVariant: ['tabular-nums'] }}>
              {Math.round(task.progress * 100)}%
            </Text>
          ) : null}
          {failed ? (
            <Button size="sm" label="Retry" accessibilityLabel={`Retry ${task.name}`} onPress={() => onRetry(task.id)} />
          ) : null}
          <IconButton
            icon={XIcon}
            tone="muted"
            label={going ? `Stop uploading ${task.name}` : `Remove ${task.name} from uploads`}
            onPress={() => onRemove(task.id)}
            className="-mr-3"
          />
        </View>
      )}
    </View>
  );
});
