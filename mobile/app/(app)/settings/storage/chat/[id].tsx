import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import { CheckIcon, ImageIcon, InfoIcon, MicIcon, PaperclipIcon, Trash2Icon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  voiceAttachment,
  voiceLength,
  voiceSpokenLength,
  type ConversationMessage,
} from '@/src/api';
import { useMediaAutoLoad } from '@/src/hooks/useConnectionQuality';
import { useChatFilesUsage, useSentFiles, useUnsendFiles } from '@/src/hooks/useChatFiles';
import { CARD_GAP, PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { toast } from '@/src/lib/toast';
import { plural } from '@/src/lib/workspaces';
import { Button } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { EmptyState } from '@/components/EmptyState';
import { FormCard, FormNotice } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { CardListSkeleton } from '@/components/Skeleton';
import { chatError, momentLabel } from '@/components/chat/chat-words';
import { FilePickRow, PickedBar } from '@/components/chat/files/ChatStorageSection';
import { chatPhotoKey } from '@/components/chat/files/FilesMessage';
import { sizeText } from '@/src/lib/size-text';

for (const Icon of [CheckIcon, ImageIcon, MicIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

const COLUMNS = 3;
const GAP = 4;
/** A photo, and one that is chosen: it steps in from its frame, as in an album. */
const FULL = { flex: 1 } as const;
const INSET = { position: 'absolute', top: 8, left: 8, right: 8, bottom: 8, borderRadius: 8, overflow: 'hidden' } as const;

/** What one message of yours uses: every photo in it, or its file. */
function bytesOf(m: ConversationMessage): number {
  return (m.attachments ?? []).reduce((sum, a) => sum + a.sizeBytes, 0);
}

/**
 * What you sent in one chat (from the storage screen): your photos as a grid,
 * your files and voice notes as rows, each with what it uses. Pick some, then Delete for
 * everyone takes them back from the chat and frees the room — in a chat you
 * have left as well, where they still count.
 */
export default function WhatYouSentScreen() {
  const { id, title: titleParam } = useLocalSearchParams<{ id: string; title?: string }>();
  const { width } = useWindowDimensions();
  const pageBottom = usePageBottom();
  const confirm = useConfirm();
  const { autoLoad } = useMediaAutoLoad();
  const { usage } = useChatFilesUsage();
  const { messages, data, loadFailed, refetch } = useSentFiles(id);
  const unsend = useUnsendFiles();
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [barHeight, setBarHeight] = useState(0);

  const chat = usage?.chats.find((c) => c.conversationId === id);
  const name = chat?.title ?? titleParam;
  const left = chat ? !chat.member : false;

  // Only what can still be taken back: an unsent one has nothing left in it.
  const live = useMemo(() => messages.filter((m) => !m.deleted_at && (m.attachments ?? []).length > 0), [messages]);
  const photos = live.filter((m) => m.kind === 'photos');
  const files = live.filter((m) => m.kind === 'file');
  const voices = live.filter((m) => m.kind === 'voice');
  const total = live.reduce((sum, m) => sum + bytesOf(m), 0);
  const pickedBytes = live.filter((m) => picked.has(m.id)).reduce((sum, m) => sum + bytesOf(m), 0);
  const tile = Math.floor((Math.min(width, 560) - PAGE_MARGIN * 2 - GAP * (COLUMNS - 1)) / COLUMNS);

  const toggle = (messageId: string) =>
    setPicked((now) => {
      const next = new Set(now);
      if (next.has(messageId)) next.delete(messageId);
      else next.add(messageId);
      return next;
    });

  /** Asking first: it can't be undone, and it reaches everyone in the chat. */
  const size = sizeText(pickedBytes);
  const askDelete = () => {
    const ids = [...picked];
    if (ids.length === 0 || unsend.isPending) return;
    confirm.ask({
      title: 'Delete for everyone?',
      message: `This takes them back for everyone in ${name ?? 'this chat'} and frees ${size}. It can't be undone.`,
      onConfirm: () => unsend.mutateAsync(ids),
      explain: chatError,
      onDone: () => {
        setPicked(new Set());
        toast(`Deleted for everyone. ${size} freed.`);
      },
    });
  };

  const count = picked.size;
  let body;
  if (!data) {
    body = loadFailed ? <LoadFailed what="what you sent" onRetry={() => void refetch()} /> : <CardListSkeleton />;
  } else if (live.length === 0) {
    body = (
      <View className="flex-1 justify-center">
        <EmptyState
          icon={PaperclipIcon}
          title="Nothing left here"
          body="Photos, files and voice notes you send in this chat from your phone show here, with what they use."
        />
      </View>
    );
  } else {
    body = (
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: 8,
          // Clear of the bar, which is only there while something is chosen.
          paddingBottom: count > 0 ? barHeight + CARD_GAP : pageBottom,
          gap: SECTION_GAP,
        }}
      >
        {left ? (
          <FormNotice
            icon={InfoIcon}
            title="You've left this chat"
            body="What you sent still counts until you delete it."
          />
        ) : null}
        <Text className="text-muted-foreground text-meta">
          Tap the ones to take back. Others in the chat stop seeing them, and the room they use is yours again.
        </Text>

        {photos.length > 0 ? (
          <View className="gap-2">
            <SectionHeading>Photos</SectionHeading>
            <View className="flex-row flex-wrap" style={{ gap: GAP }}>
              {photos.map((m) => {
                const first = m.attachments?.find((a) => a.status === 'ready') ?? m.attachments?.[0];
                const n = m.attachments?.length ?? 0;
                const on = picked.has(m.id);
                const uri = first?.status === 'ready' ? (autoLoad && first.thumbUrl ? first.thumbUrl : first.blur) : null;
                return (
                  <Pressable
                    key={m.id}
                    onPress={() => toggle(m.id)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={`${n === 1 ? 'Photo' : `${n} photos`}, ${sizeText(bytesOf(m))}, ${momentLabel(m.created_at)}`}
                    className={`rounded-[10px] overflow-hidden active:opacity-60 ${on ? 'bg-primary/20' : 'bg-muted'}`}
                    style={{ width: tile, height: tile }}
                  >
                    {uri && first ? (
                      <View style={on ? INSET : FULL}>
                        <Image
                          source={uri === first.thumbUrl ? { uri, cacheKey: chatPhotoKey(first.id, 'thumb') } : { uri }}
                          cachePolicy={uri === first.thumbUrl ? 'memory-disk' : 'memory'}
                          contentFit="cover"
                          style={{ width: '100%', height: '100%' }}
                        />
                      </View>
                    ) : (
                      <View className="flex-1 items-center justify-center">
                        <ImageIcon size={20} className="text-muted-foreground" />
                      </View>
                    )}
                    {n > 1 ? (
                      <View className="absolute top-1.5 left-1.5 rounded-full px-1.5 bg-scrim/55">
                        <Text className="text-white text-eyebrow font-bold">{n}</Text>
                      </View>
                    ) : null}
                    <View className="absolute bottom-0 left-0 right-0 px-1.5 py-1 bg-scrim/55">
                      <Text className="text-white text-eyebrow font-semibold">{sizeText(bytesOf(m))}</Text>
                    </View>
                    <TileMark on={on} />
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {files.length > 0 ? (
          <View className="gap-2">
            <SectionHeading>Files</SectionHeading>
            <FormCard>
              {files.map((m, i) => {
                const a = m.attachments?.[0];
                // Its pages, or what it is, and its size as the rest of the page writes one.
                const detail = a ? `${a.pages ? plural(a.pages, 'page') : 'PDF'} · ${sizeText(a.sizeBytes)} · ` : '';
                return (
                  <FilePickRow
                    key={m.id}
                    lead={
                      <View className="w-9 h-11 rounded-[10px] bg-destructive/10 items-center justify-end pb-1.5">
                        <Text className="text-destructive text-eyebrow font-bold">PDF</Text>
                      </View>
                    }
                    title={a?.name ?? 'File'}
                    note={`${detail}${momentLabel(m.created_at)}`}
                    on={picked.has(m.id)}
                    onPress={() => toggle(m.id)}
                    className={i === 0 ? 'px-4' : 'px-4 border-t border-border/40'}
                  />
                );
              })}
            </FormCard>
          </View>
        ) : null}

        {voices.length > 0 ? (
          <View className="gap-2">
            <SectionHeading>Voice notes</SectionHeading>
            <FormCard>
              {voices.map((m, i) => {
                const a = voiceAttachment(m) ?? m.attachments?.[0];
                const length = a?.durationMs ? voiceLength(a.durationMs) : null;
                const uses = sizeText(bytesOf(m));
                const when = momentLabel(m.created_at);
                return (
                  <FilePickRow
                    key={m.id}
                    lead={<MicIcon size={20} className="text-secondary-foreground" />}
                    title={length ? `Voice note · ${length}` : 'Voice note'}
                    note={`${uses} · ${when}`}
                    on={picked.has(m.id)}
                    onPress={() => toggle(m.id)}
                    accessibilityLabel={`Voice note${a?.durationMs ? `, ${voiceSpokenLength(a.durationMs)}` : ''}, ${uses}, ${when}`}
                    className={i === 0 ? 'px-4' : 'px-4 border-t border-border/40'}
                  />
                );
              })}
            </FormCard>
          </View>
        ) : null}

        {data && data.total > messages.length ? (
          <Text className="text-muted-foreground text-meta text-center">
            The newest {messages.length.toLocaleString()} are here. Delete some to see older ones.
          </Text>
        ) : null}
      </ScrollView>
    );
  }

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      {/* The chat's name has the title to itself: with "What you sent in"
          before it, there was room for nine letters of it. */}
      <ScreenHeader
        title={name ?? 'This chat'}
        subtitle={live.length > 0 ? `What you sent · ${sizeText(total)} of your storage` : 'What you sent'}
      />
      <View className="flex-1">
        {body}
      </View>
      {count > 0 ? (
        <PickedBar onHeight={setBarHeight}>
          <Button
            size="lg"
            tone="danger"
            icon={Trash2Icon}
            label={`Delete for everyone · ${size}`}
            busy={unsend.isPending && 'Deleting…'}
            onPress={askDelete}
            accessibilityLabel={`Delete for everyone, ${count} picked, ${size}`}
          />
        </PickedBar>
      ) : null}
      {confirm.element}
    </SafeAreaView>
  );
}

/** The mark on a photo, as an album draws it: filled when chosen, an empty ring when not. */
function TileMark({ on }: { on: boolean }) {
  return (
    <View
      className={`absolute right-1.5 top-1.5 w-6 h-6 rounded-full items-center justify-center border-2 border-white ${
        on ? 'bg-action' : 'bg-scrim/25'
      }`}
      pointerEvents="none"
    >
      {on ? <CheckIcon size={14} strokeWidth={3} className="text-action-foreground" /> : null}
    </View>
  );
}
