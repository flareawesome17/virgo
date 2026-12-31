import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, IconButton, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { EmptyState } from '@/components/EmptyState';
import { FormCard, FormField, FormInput, FormSaveError } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { SheetHeader } from '@/components/SheetHeader';
import { RowsSkeleton } from '@/components/Skeleton';
import { MAX_SAVED_REPLIES, type SavedReply } from '@/src/api';
import { useDeleteSavedReply, useSavedReplies, useSaveReply } from '@/src/hooks/useChat';
import { PAGE_MARGIN } from '@/src/lib/layout';
import { SAVED_REPLIES_ICON } from './cards/card-icons';
import { chatError } from './chat-words';

const TITLE_MAX = 60;
const BODY_MAX = 2000;

type Mode = { kind: 'list' } | { kind: 'manage' } | { kind: 'form'; reply: SavedReply | null; from: 'list' | 'manage' };

/**
 * Saved replies: answers given often — rates, what's included, the down
 * payment — put into the message box with one tap, to change before sending.
 *
 * One sheet with three faces: the list, the list to manage (change or
 * delete each), and the small form for a new one or a change. The sheet
 * rises with the keyboard and its form scrolls inside it, so the field being
 * typed in and the Save under it stay above the keyboard on a small phone.
 */
export function SavedRepliesSheet({
  visible,
  onClose,
  onClosed,
  onPick,
}: {
  visible: boolean;
  onClose: () => void;
  /** Once it has fully gone: when the message box can take the keyboard. */
  onClosed?: () => void;
  /** The words of the one tapped, for the composer. */
  onPick: (body: string) => void;
}) {
  const { replies, isLoading, loadFailed, refetch } = useSavedReplies(visible);
  const save = useSaveReply();
  const remove = useDeleteSavedReply();
  const confirm = useConfirm();
  const [mode, setMode] = useState<Mode>({ kind: 'list' });
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');

  const atLimit = replies.length >= MAX_SAVED_REPLIES;
  const managing = mode.kind === 'manage';

  const openForm = (reply: SavedReply | null) => {
    setTitle(reply?.title ?? '');
    setBody(reply?.body ?? '');
    // The last form's failure is not this one's.
    save.reset();
    setMode({ kind: 'form', reply, from: managing ? 'manage' : 'list' });
  };

  /**
   * A pull, a tap outside or Android's back. From the form it goes back a
   * step, as Cancel does, and asks first when something was typed: it used to
   * close the sheet, and the words were gone.
   */
  const close = () => {
    if (save.isPending) return;
    if (mode.kind !== 'form') {
      onClose();
      return;
    }
    const back = () => setMode({ kind: mode.from });
    if (title === (mode.reply?.title ?? '') && body === (mode.reply?.body ?? '')) {
      back();
      return;
    }
    confirm.ask({
      title: 'Discard your changes?',
      message: 'What you have typed here will be lost.',
      confirmLabel: 'Discard',
      busyLabel: 'Discarding…',
      cancelLabel: 'Keep editing',
      onConfirm: () => undefined,
      onDone: back,
    });
  };

  // Each time it opens, it opens on the list.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setMode({ kind: 'list' });
  }

  const confirmDelete = (reply: SavedReply) =>
    confirm.ask({
      title: `Delete “${reply.title}”?`,
      message: 'It goes from your phone, the web and the desktop app.',
      onConfirm: () => remove.mutateAsync(reply.id),
      explain: chatError,
    });

  const submit = () => {
    if (mode.kind !== 'form') return;
    const t = title.trim();
    const b = body.trim();
    if (!t || !b || save.isPending) return;
    save.mutate(
      { id: mode.reply?.id, title: t, body: b },
      { onSuccess: () => setMode({ kind: mode.from }) },
    );
  };

  let content;
  if (mode.kind === 'form') {
    const ready = title.trim().length > 0 && body.trim().length > 0;
    content = (
      <ScrollView
        style={{ flexShrink: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="none"
        contentContainerStyle={{ paddingBottom: 12 }}
      >
        <SheetHeader
          title={mode.reply ? 'Change saved reply' : 'New saved reply'}
          note="Only you see the name. The words go into your message."
        />
        <View className="px-5 gap-5">
          <FormField label="Name">
            <FormInput
              value={title}
              onChangeText={setTitle}
              autoFocus={!mode.reply}
              maxLength={TITLE_MAX}
              placeholder="Wedding rates 2027"
              returnKeyType="next"
            />
          </FormField>
          <FormField label="Words" hint={body.length > BODY_MAX - 200 ? `${body.length} / ${BODY_MAX}` : undefined}>
            <FormInput
              value={body}
              onChangeText={setBody}
              multiline
              minHeight={112}
              maxLength={BODY_MAX}
              placeholder="Photo only ₱45,000 · Photo and video ₱75,000…"
              style={{ maxHeight: 180 }}
            />
          </FormField>

          {save.isError ? <FormSaveError error={save.error} title="Couldn’t save it" /> : null}

          <View className="flex-row gap-3">
            <Button
              size="lg"
              tone="quiet"
              label="Cancel"
              onPress={() => setMode({ kind: mode.from })}
              disabled={save.isPending}
              className="flex-1"
            />
            <Button
              size="lg"
              label="Save"
              onPress={submit}
              disabled={!ready}
              busy={save.isPending && 'Saving…'}
              className="flex-1"
            />
          </View>
        </View>
      </ScrollView>
    );
  } else {
    content = (
      <View style={{ flexShrink: 1 }}>
        <SheetHeader
          title="Saved replies"
          note={
            managing
              ? 'Change or delete any of them.'
              : 'Tap one to put it in your message. Change anything before you send.'
          }
          right={
            replies.length > 0 ? (
              <TextButton
                label={managing ? 'Done' : 'Edit'}
                accessibilityLabel={managing ? 'Done' : 'Edit saved replies'}
                onPress={() => setMode({ kind: managing ? 'list' : 'manage' })}
                className="px-2"
              />
            ) : undefined
          }
        />

        <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN }}>
          {isLoading ? (
            <RowsSkeleton label="Loading your saved replies" className="" />
          ) : loadFailed && replies.length === 0 ? (
            <LoadFailed what="your saved replies" onRetry={() => refetch()} compact />
          ) : replies.length === 0 ? (
            <EmptyState
              compact
              icon={SAVED_REPLIES_ICON}
              title="No saved replies yet"
              body="Save the answers you give often, like your rates or what a package includes."
            />
          ) : (
            <FormCard>
              {replies.map((reply, i) => (
                <View
                  key={reply.id}
                  className={`flex-row items-center ${i > 0 ? 'border-t border-border/40' : ''}`}
                >
                  {/* ListRow's looks, by hand: its note would show a long reply whole. */}
                  <Pressable
                    onPress={() => (managing ? openForm(reply) : onPick(reply.body))}
                    accessibilityRole="button"
                    accessibilityLabel={managing ? `Change ${reply.title}` : reply.title}
                    accessibilityHint={managing ? undefined : 'Puts it in your message'}
                    className="flex-1 min-w-0 min-h-[52px] justify-center px-4 py-2.5 active:opacity-60"
                  >
                    <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                      {reply.title}
                    </Text>
                    <Text className="text-muted-foreground text-meta" numberOfLines={2}>
                      {reply.body}
                    </Text>
                  </Pressable>
                  {managing ? (
                    <View className="flex-row items-center pr-1">
                      <IconButton icon={PencilIcon} label={`Change ${reply.title}`} onPress={() => openForm(reply)} />
                      <IconButton
                        icon={Trash2Icon}
                        tone="danger"
                        label={`Delete ${reply.title}`}
                        busy={remove.isPending && remove.variables === reply.id}
                        onPress={() => confirmDelete(reply)}
                      />
                    </View>
                  ) : null}
                </View>
              ))}
            </FormCard>
          )}
        </ScrollView>

        <View className="px-5 pt-3 pb-3 gap-2">
          <Button
            size="lg"
            tone="quiet"
            icon={PlusIcon}
            label="New saved reply"
            onPress={() => openForm(null)}
            disabled={atLimit || isLoading}
          />
          <Text className="text-muted-foreground text-meta text-center">
            {atLimit
              ? `That's ${MAX_SAVED_REPLIES}, the most you can keep. Delete one to make room.`
              : `Up to ${MAX_SAVED_REPLIES}. They follow you to the web and the desktop app.`}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <BottomSheet visible={visible} onClose={close} onClosed={onClosed}>
      {content}
      {/* Inside the sheet: iOS shows nothing presented over it from outside. */}
      {confirm.element}
    </BottomSheet>
  );
}
