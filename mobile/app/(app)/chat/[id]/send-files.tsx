import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { DatabaseIcon, PlusIcon, XIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  chatFileSize,
  MAX_CHAT_CAPTION,
  MAX_CHAT_PHOTOS,
} from '@/src/api';
import { useAuth, useConversation, useParticipants, useUsage } from '@/src/hooks';
import { getConnectionQuality } from '@/src/hooks/useConnectionQuality';
import {
  dropChatFile,
  keepChatFile,
  pickChatPhotos,
  shrinkChatPhoto,
  type LocalChatFile,
} from '@/src/lib/chat-files';
import { queueChatFiles } from '@/src/lib/chat-uploads';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { CARD_GAP, PAGE_MARGIN } from '@/src/lib/layout';
import { TextButton } from '@/components/Button';
import { FormFooter, FormInput } from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { InsetFrame } from '@/components/InsetFrame';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { goBackOr } from '@/components/ScreenHeader';
import { toast } from '@/src/lib/toast';
import { quoteLine, STORAGE_FULL_WORDS } from '@/components/chat/files/files-words';
import { takePicked, type PickedForChat } from '@/components/chat/files/picked';
import { requestInThread } from '@/components/chat/thread-requests';
import { sizeText } from '@/src/lib/size-text';

for (const Icon of [DatabaseIcon, PlusIcon, XIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

const THUMB = 52;
/** Over a photograph, in either theme. */
const INK = '#FFFFFF';

/** One photo on its way to being sent: shown at once, shrunk behind it. */
interface Item {
  key: string;
  /** What the picker gave: drawn while the small copy is made. */
  preview: string;
  fileName: string | null;
  ready: LocalChatFile | null;
  failed: boolean;
}

let itemCount = 0;
const itemsFrom = (assets: { uri: string; fileName?: string | null }[]): Item[] =>
  assets.map((a) => ({ key: `p${++itemCount}`, preview: a.uri, fileName: a.fileName ?? null, ready: null, failed: false }));

/**
 * Check, then send (board 141): what is about to go from this phone, what it
 * costs of your storage, and a caption. Photos can be taken out, or more
 * added, up to ten.
 *
 * Send closes this at once: the message is in the thread straight away, from
 * this phone's copies, and the upload carries on from there (chat-uploads).
 */
export default function SendFilesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [picked] = useState<PickedForChat | null>(() => (id ? takePicked(id) : null));
  // Nothing handed over (a reload, a link): there is nothing to check.
  useEffect(() => {
    if (!picked) goBackOr();
  }, [picked]);
  if (!id || !picked) return <InsetFrame edges={['top']}>{null}</InsetFrame>;
  return <SendFiles conversationId={id} picked={picked} />;
}

function SendFiles({ conversationId, picked }: { conversationId: string; picked: PickedForChat }) {
  const queryClient = useQueryClient();
  const { width } = useWindowDimensions();
  const { user } = useAuth();
  const { participants } = useParticipants(conversationId);
  const { conversation } = useConversation(conversationId);
  const { usage, storageUsedBytes, storageLimitBytes } = useUsage();

  const isPhotos = picked.kind === 'photos';
  const [items, setItems] = useState<Item[]>(() => (picked.kind === 'photos' ? itemsFrom(picked.assets) : []));
  const [selected, setSelected] = useState(0);
  const [caption, setCaption] = useState('');
  const [sending, setSending] = useState(false);
  const [leftOut, setLeftOut] = useState(0);
  const sent = useRef(false);
  // The photos are still on the phone; words typed here are nowhere else.
  const { allowLeave } = useDiscardGuard({ caption });

  // Who it goes to: the other person in a direct chat, the chat's name in a group.
  const isGroup = conversation?.isGroup ?? participants.length > 2;
  const other = participants.find((p) => p.id !== user?.id);
  const to = isGroup ? (conversation?.title?.trim() || 'this chat') : (other?.name ?? conversation?.title ?? 'this chat');

  const itemsRef = useRef(items);
  itemsRef.current = items;

  // Each photo shrunk in turn, at the size this line can carry (rule 5).
  const working = useRef(false);
  useEffect(() => {
    if (working.current) return;
    const next = items.find((i) => !i.ready && !i.failed);
    if (!next) return;
    working.current = true;
    shrinkChatPhoto({ uri: next.preview, fileName: next.fileName }, getConnectionQuality())
      .then((ready) => {
        // Taken out while it was being made, or left: its copy goes too.
        if (sent.current || !itemsRef.current.some((i) => i.key === next.key)) {
          void dropChatFile(ready.uri);
          return;
        }
        setItems((now) => now.map((i) => (i.key === next.key ? { ...i, ready } : i)));
      })
      .catch(() => {
        setItems((now) => now.filter((i) => i.key !== next.key));
        setLeftOut((n) => n + 1);
      })
      .finally(() => {
        working.current = false;
        // Wake the effect for the next one, even if nothing else changed.
        setItems((now) => [...now]);
      });
  }, [items]);

  // Left without sending: the small copies go.
  useEffect(
    () => () => {
      if (sent.current) return;
      for (const i of itemsRef.current) if (i.ready) void dropChatFile(i.ready.uri);
    },
    [],
  );

  // Every photo gone: nothing left to send. Said, when it's because none could be read.
  useEffect(() => {
    if (!isPhotos || items.length > 0 || sending) return;
    if (leftOut > 0) {
      toast({
        text: `${leftOut === 1 ? "That photo couldn't" : "Those photos couldn't"} be read. Try a different one, or save it as a JPEG first.`,
        icon: 'failed',
      });
    }
    // A caption for nothing is not worth asking about.
    allowLeave();
    goBackOr();
  }, [isPhotos, items.length, sending, leftOut, allowLeave]);

  const at = Math.min(selected, Math.max(items.length - 1, 0));
  const current = items[at];
  const preparing = isPhotos && items.some((i) => !i.ready);
  const file = picked.kind === 'file' ? picked.file : null;
  const total = isPhotos ? items.reduce((sum, i) => sum + (i.ready?.size ?? 0), 0) : (file?.size ?? 0);
  const left = storageLimitBytes != null ? Math.max(storageLimitBytes - storageUsedBytes, 0) : null;
  // Known not to fit: said here, before anything is asked of the server.
  const wontFit = !!usage && left != null && !preparing && total > left;

  const removeCurrent = () => {
    if (!current) return;
    if (current.ready) void dropChatFile(current.ready.uri);
    setItems((now) => now.filter((i) => i.key !== current.key));
  };

  const addMore = useCallback(async () => {
    const room = MAX_CHAT_PHOTOS - items.length;
    if (room <= 0) return;
    try {
      const assets = await pickChatPhotos(room);
      if (!assets) return;
      const added = itemsFrom(assets);
      setItems((now) => [...now, ...added].slice(0, MAX_CHAT_PHOTOS));
      setSelected(items.length);
    } catch {
      toast({ text: "Couldn't open your photos. Try again.", icon: 'failed' });
    }
  }, [items.length]);

  const send = async () => {
    if (sending || preparing || wontFit) return;
    const files = isPhotos ? items.map((i) => i.ready).filter((f): f is LocalChatFile => !!f) : file ? [file] : [];
    if (files.length === 0) return;
    setSending(true);
    try {
      // Into the app's own folder first: the caches can be cleared before it's sent.
      const kept = await Promise.all(files.map(keepChatFile));
      sent.current = true;
      const replyTo = picked.replyTo;
      queueChatFiles(queryClient, {
        conversationId,
        kind: isPhotos ? 'photos' : 'file',
        files: kept,
        caption: caption.trim() ? caption.trim().slice(0, MAX_CHAT_CAPTION) : null,
        replyToId: replyTo?.id,
        replyToSender: replyTo?.sender_name ?? null,
        replyToLine: replyTo ? quoteLine(replyTo) : null,
      });
      requestInThread(conversationId, { kind: 'files-sent' });
      allowLeave();
      goBackOr();
    } catch {
      setSending(false);
      toast({ text: "Couldn't get that ready to send. Check your phone has some space, then try again.", icon: 'failed' });
    }
  };

  const count = items.length;
  const subtitle = isPhotos ? `${count === 1 ? '1 photo' : `${count} photos`} from your phone` : 'A file from your phone';
  const label = isPhotos ? (count === 1 ? 'Send photo' : `Send ${count} photos`) : 'Send file';
  const previewHeight = Math.min(width - 2 * PAGE_MARGIN, 420);

  return (
    <InsetFrame edges={['top']}>
      <FormHeader title={`Send to ${to}`} subtitle={subtitle} />

      <KeyboardFrame>
        <View className="flex-1">
          <KeyboardScroll
            className="flex-1"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: CARD_GAP, paddingBottom: 24, gap: CARD_GAP }}
          >
            {isPhotos && current ? (
              <>
                {/* The one picked out, large, with a way to take it out. */}
                <View className="rounded-[20px] overflow-hidden bg-muted" style={{ height: previewHeight }}>
                  <Image
                    source={{ uri: current.ready?.uri ?? current.preview }}
                    // The whole photo, as it will be sent: cover cut a portrait
                    // down to its middle (board 321).
                    contentFit="contain"
                    style={{ width: '100%', height: '100%' }}
                    accessible
                    accessibilityRole="image"
                    accessibilityLabel={`Photo ${at + 1} of ${count}`}
                  />
                  <Pressable
                    onPress={removeCurrent}
                    accessibilityRole="button"
                    accessibilityLabel="Take this photo out"
                    hitSlop={4}
                    className="absolute top-2.5 right-2.5 w-9 h-9 rounded-full bg-scrim/55 items-center justify-center active:opacity-60"
                  >
                    <XIcon size={17} className="text-white" />
                  </Pressable>
                </View>

                {/* All of them; the + adds more, up to ten. */}
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
                  {items.map((item, i) => (
                    <Pressable
                      key={item.key}
                      onPress={() => setSelected(i)}
                      accessibilityRole="button"
                      accessibilityLabel={`Photo ${i + 1} of ${count}`}
                      accessibilityState={{ selected: i === at }}
                      className={`rounded-[10px] overflow-hidden bg-muted active:opacity-60 ${i === at ? 'border-2 border-primary' : ''}`}
                      style={{ width: THUMB, height: THUMB }}
                    >
                      <Image source={{ uri: item.ready?.uri ?? item.preview }} contentFit="cover" style={{ width: '100%', height: '100%' }} />
                      {!item.ready ? (
                        <View className="absolute inset-0 items-center justify-center bg-scrim/55">
                          <ActivityIndicator size="small" color={INK} />
                        </View>
                      ) : null}
                    </Pressable>
                  ))}
                  {count < MAX_CHAT_PHOTOS ? (
                    <Pressable
                      onPress={() => void addMore()}
                      accessibilityRole="button"
                      accessibilityLabel="Add more photos"
                      accessibilityHint={`Up to ${MAX_CHAT_PHOTOS} at a time`}
                      className="rounded-[10px] bg-muted items-center justify-center active:opacity-60"
                      style={{ width: THUMB, height: THUMB }}
                    >
                      <PlusIcon size={20} className="text-foreground" />
                    </Pressable>
                  ) : null}
                </ScrollView>
              </>
            ) : file ? (
              // A PDF: what it is and how big.
              <View className="rounded-[20px] bg-card border border-border/40 flex-row items-center gap-3 p-4">
                <View className="w-11 h-[52px] rounded-[10px] bg-destructive/10 items-center justify-end pb-2">
                  <Text className="text-destructive text-meta font-bold">PDF</Text>
                </View>
                <View className="flex-1 min-w-0">
                  <Text className="text-foreground text-body font-semibold" numberOfLines={2}>
                    {file.name}
                  </Text>
                  <Text className="text-muted-foreground text-meta">PDF · {chatFileSize(file.size)}</Text>
                </View>
              </View>
            ) : null}

            {leftOut > 0 ? (
              <Text className="text-muted-foreground text-meta">
                {leftOut === 1
                  ? "1 photo couldn't be read, so it was left out."
                  : `${leftOut} photos couldn't be read, so they were left out.`}
              </Text>
            ) : null}

            <FormInput
              value={caption}
              onChangeText={setCaption}
              placeholder="Add a caption…"
              maxLength={MAX_CHAT_CAPTION}
              multiline
              minHeight={52}
              accessibilityLabel="Caption"
              style={{ maxHeight: 140 }}
            />

            {/* What it costs, before it costs it. */}
            <View className="rounded-[20px] border border-border/40 bg-card p-4 flex-row items-start gap-3">
              <DatabaseIcon size={20} className="text-secondary-foreground" />
              {preparing ? (
                <Text className="flex-1 text-secondary-foreground text-meta">
                  Getting {count === 1 ? 'it' : 'them'} ready to send…
                </Text>
              ) : wontFit ? (
                <View className="flex-1">
                  <Text className="text-foreground text-meta">
                    <Text className="font-bold">{`${chatFileSize(total)} won't fit`}</Text>
                    {` · ${sizeText(left ?? 0)} left. `}
                    {STORAGE_FULL_WORDS}
                  </Text>
                  <TextButton
                    small
                    label="Open Storage"
                    onPress={() => router.push('/settings/storage')}
                    className="self-start -mb-2"
                  />
                </View>
              ) : (
                <Text className="flex-1 text-secondary-foreground text-meta">
                  <Text className="text-foreground font-bold">{chatFileSize(total)} of your storage</Text>
                  {left != null ? ` · ${sizeText(left)} left.` : '.'}
                  {isPhotos ? ' Sent as smaller copies. For full-size files, send them from an album.' : ''}
                </Text>
              )}
            </View>
          </KeyboardScroll>
        </View>

        <FormFooter
          label={sending ? 'Sending…' : label}
          onPress={() => void send()}
          disabled={preparing || wontFit}
          busy={sending}
        />
      </KeyboardFrame>
    </InsetFrame>
  );
}

