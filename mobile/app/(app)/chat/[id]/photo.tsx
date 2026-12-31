import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import * as FileSystem from 'expo-file-system/legacy';
import * as MediaLibrary from 'expo-media-library';
import * as WebBrowser from 'expo-web-browser';
import { markSavedToDevice, useSavedToDevice } from '@/src/lib/saved-to-device';
import {
  AlertCircleIcon,
  CheckIcon,
  ClockIcon,
  DownloadIcon,
  ForwardIcon,
  ImageOffIcon,
  ImagesIcon,
  ReplyIcon,
  type LucideIcon,
} from 'lucide-react-native';
import {
  ApiError,
  filesCaption,
  isStorageFull,
  type Album,
  type ChatAttachment,
  type ConversationMessage,
} from '@/src/api';
import { useAuth, useConversation, useParticipants } from '@/src/hooks';
import { findThreadMessage } from '@/src/hooks/useChat';
import { attachmentLink, useAddToAlbum } from '@/src/hooks/useChatFiles';
import { canSaveToPhotos } from '@/src/lib/photo-permission';
import { EmptyState } from '@/components/EmptyState';
import { InsetFrame } from '@/components/InsetFrame';
import { LightStatusBar } from '@/components/LightStatusBar';
import { ZoomBadge, ZoomableFrame } from '@/components/ShowcaseViewer';
import { goBackOr } from '@/components/ScreenHeader';
import { ViewerBar } from '@/components/ViewerBar';
import { chatError, groupError } from '@/components/chat/chat-words';
import { dayLabel } from '@/src/lib/dates';
import { toast } from '@/src/lib/toast';
import { ForwardSheet } from '@/components/chat/ForwardSheet';
import { AlbumPickSheet } from '@/components/chat/files/AlbumPickSheet';
import { chatPhotoKey } from '@/components/chat/files/FilesMessage';
import { alertStorageFull } from '@/components/chat/files/files-words';
import { forgetChatPhoto, shownChatPhoto } from '@/components/chat/files/viewer-handoff';
import { requestInThread } from '@/components/chat/thread-requests';
import { timeLabel } from '@/components/chat/ThreadRows';

/** White in both themes: this screen is always dark. */
const INK = '#FFFFFF';

/**
 * The message as the thread holds it now — a reaction, an unsend — or as it
 * was handed over when the thread no longer holds it.
 */
function useLiveMessage(conversationId: string, messageId: string): ConversationMessage | null {
  const queryClient = useQueryClient();
  const read = useCallback(
    () => findThreadMessage(queryClient, conversationId, messageId) ?? shownChatPhoto(messageId),
    [queryClient, conversationId, messageId],
  );
  const [message, setMessage] = useState(read);
  useEffect(
    () =>
      queryClient.getQueryCache().subscribe(() => {
        const next = read();
        setMessage((prev) => (prev === next ? prev : next));
      }),
    [queryClient, read],
  );
  useEffect(() => () => forgetChatPhoto(messageId), [messageId]);
  return message;
}

/**
 * A chat photo, full screen (board 143): who sent it and when, which of the
 * message's photos this is, its caption, and Reply, Forward, Save and Add to
 * album. Swiped between the message's photos by a paging list.
 *
 * Each photo zooms the way a showcase's does, with the same piece
 * (ZoomableFrame): pinch or double tap to look closely at focus, drag to look
 * around, drag down to close (board 296). Its pans only exist while they have
 * work to do — on iOS a pan inside the paging list otherwise stops the list
 * scrolling.
 *
 * Opening it is what loads the full photo; the thumbnail stands in until then.
 */
export default function ChatPhotoScreen() {
  const params = useLocalSearchParams<{ id: string; messageId: string; index?: string }>();
  if (!params.id || !params.messageId) return null;
  return (
    <ChatPhotoViewer
      conversationId={params.id}
      messageId={params.messageId}
      startAt={Math.max(0, Number(params.index) || 0)}
    />
  );
}

function ChatPhotoViewer({
  conversationId,
  messageId,
  startAt,
}: {
  conversationId: string;
  messageId: string;
  startAt: number;
}) {
  const { width: windowWidth } = useWindowDimensions();
  const { user } = useAuth();
  const { participants } = useParticipants(conversationId);
  const { conversation } = useConversation(conversationId);
  const message = useLiveMessage(conversationId, messageId);
  const addToAlbum = useAddToAlbum(conversationId);

  const photos = useMemo(
    () => (message?.attachments ?? []).filter((a) => a.kind === 'photo'),
    [message?.attachments],
  );
  const [page, setPage] = useState(() => Math.min(startAt, Math.max(photos.length - 1, 0)));
  const [pageSize, setPageSize] = useState({ width: windowWidth, height: 0 });
  const [saving, setSaving] = useState(false);
  const [forwarding, setForwarding] = useState(false);
  const [picking, setPicking] = useState(false);
  const [addingTo, setAddingTo] = useState<string | null>(null);
  /** How far in the photo in view is; 1 is the whole of it. */
  const [zoom, setZoom] = useState(1);
  const zoomed = zoom > 1.01;
  const listRef = useRef<FlatList<ChatAttachment>>(null);

  // Unsent while open: there is nothing left to show.
  const gone = !message || !!message.deleted_at || photos.length === 0;
  useEffect(() => {
    if (message?.deleted_at) goBackOr();
  }, [message?.deleted_at]);

  const current = photos[Math.min(page, photos.length - 1)] ?? null;
  /** Saved to this phone before, by this app — see saved-to-device.ts. */
  const savedHere = useSavedToDevice(current ? `chat:${current.id}` : null);
  const mine = message?.sender_id === user?.id;
  const isGroup = conversation?.isGroup ?? participants.length > 2;
  const other = participants.find((p) => p.id !== user?.id);
  const chatName = isGroup ? (conversation?.title?.trim() || 'this chat') : (other?.name ?? conversation?.title ?? 'this chat');
  const who = mine ? 'You' : (message?.sender_name ?? 'Someone');
  const when = message ? `${dayLabel(message.created_at)}, ${timeLabel(message.created_at)} · in ${chatName}` : '';
  const caption = message ? filesCaption(message) : null;
  const allIn = photos.length > 0 && photos.every((a) => a.status === 'ready');

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width !== pageSize.width || height !== pageSize.height) setPageSize({ width, height });
  };

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const w = pageSize.width || windowWidth;
      const next = Math.round(e.nativeEvent.contentOffset.x / w);
      setPage((prev) => (prev === next ? prev : Math.max(0, Math.min(next, photos.length - 1))));
    },
    [pageSize.width, windowWidth, photos.length],
  );

  const reply = () => {
    if (!message) return;
    requestInThread(conversationId, { kind: 'reply', messageId: message.id });
    goBackOr();
  };

  /**
   * Into the phone's Photos, as the album viewer saves: add-only permission,
   * the file downloaded from its hour's link, then handed to the library.
   * On the web there is no library: the link downloads it.
   */
  const save = async () => {
    if (!message || !current || current.status !== 'ready' || saving) return;
    setSaving(true);
    let local: string | null = null;
    try {
      const { url } = await attachmentLink(conversationId, message.id, current.id);
      if (Platform.OS === 'web') {
        await WebBrowser.openBrowserAsync(url);
        return;
      }
      if (!(await canSaveToPhotos('this photo'))) return;
      const ext = current.contentType === 'image/png' ? 'png' : current.contentType === 'image/jpeg' ? 'jpg' : 'webp';
      const result = await FileSystem.downloadAsync(url, `${FileSystem.cacheDirectory}chat-${current.id}.${ext}`);
      local = result.uri;
      if (result.status < 200 || result.status >= 300) throw new Error('not downloaded');
      await MediaLibrary.saveToLibraryAsync(result.uri);
      markSavedToDevice([`chat:${current.id}`]);
      toast('Saved to your Photos');
    } catch (err) {
      // Gone (unsent meanwhile) says so; anything else is the connection.
      toast({
        text:
          err instanceof ApiError && err.status === 404
            ? chatError(err)
            : "Couldn't save it. Check your connection and try again.",
        icon: 'failed',
      });
    } finally {
      if (local) void FileSystem.deleteAsync(local, { idempotent: true }).catch(() => undefined);
      setSaving(false);
    }
  };

  const addTo = (album: Album) => {
    if (!message || !current) return;
    setAddingTo(album.id);
    addToAlbum.mutate(
      { messageId: message.id, attachmentId: current.id, albumId: album.id },
      {
        onSuccess: () => {
          setPicking(false);
          toast(`Added to ${album.name}`);
        },
        onError: (err) => {
          setPicking(false);
          if (isStorageFull(err)) {
            alertStorageFull();
            return;
          }
          // An album you may no longer add to: the server's 403 says which.
          toast({ text: groupError(err), icon: 'failed' });
        },
        onSettled: () => setAddingTo(null),
      },
    );
  };

  const renderItem = useCallback(
    ({ item }: { item: ChatAttachment }) => (
      <View style={{ width: pageSize.width || windowWidth, height: pageSize.height }} className="items-center justify-center">
        {item.status === 'ready' && item.url ? (
          <ZoomableFrame
            width={pageSize.width || windowWidth}
            height={pageSize.height}
            onZoomChange={setZoom}
            onDismiss={() => goBackOr()}
          >
            <Image
              source={{ uri: item.url, cacheKey: chatPhotoKey(item.id, 'full') }}
              placeholder={
                item.thumbUrl
                  ? { uri: item.thumbUrl, cacheKey: chatPhotoKey(item.id, 'thumb') }
                  : item.blur
                    ? { uri: item.blur }
                    : undefined
              }
              placeholderContentFit="contain"
              cachePolicy="memory-disk"
              contentFit="contain"
              transition={160}
              style={{ width: '100%', height: '100%' }}
              accessible
              accessibilityRole="image"
              accessibilityLabel={`${item.name}. Pinch or double tap to zoom.`}
            />
          </ZoomableFrame>
        ) : item.status === 'failed' ? (
          <EmptyState compact onDark icon={AlertCircleIcon} title="This photo didn’t arrive" />
        ) : (
          <EmptyState compact onDark icon={ClockIcon} title="Still on its way" />
        )}
      </View>
    ),
    [pageSize.width, pageSize.height, windowWidth],
  );

  return (
    <InsetFrame edges={['top', 'bottom']} className="flex-1 bg-black">
      <LightStatusBar />
      {/* Who, when and where; and which of them. */}
      <ViewerBar
        solid
        title={who}
        detail={when}
        onClose={() => goBackOr()}
        right={
          photos.length > 1 ? (
            <Text
              className="text-white/75 text-meta font-semibold self-center pr-3"
              style={{ fontVariant: ['tabular-nums'] }}
              accessibilityLabel={`Photo ${page + 1} of ${photos.length}`}
            >
              {page + 1} of {photos.length}
            </Text>
          ) : undefined
        }
      />

      <View className="flex-1" onLayout={onLayout}>
        {gone ? (
          <View className="flex-1 justify-center">
            <EmptyState onDark icon={ImageOffIcon} title="This photo isn’t here any more" />
          </View>
        ) : pageSize.height > 0 ? (
          <FlatList
            ref={listRef}
            data={photos}
            keyExtractor={(a) => a.id}
            renderItem={renderItem}
            horizontal
            pagingEnabled
            // While a photo is magnified, a sideways drag pans it rather than
            // paging away from it.
            scrollEnabled={!zoomed}
            showsHorizontalScrollIndicator={false}
            initialScrollIndex={Math.min(startAt, photos.length - 1)}
            getItemLayout={(_data, index) => ({
              length: pageSize.width,
              offset: pageSize.width * index,
              index,
            })}
            onScroll={onScroll}
            scrollEventThrottle={32}
            windowSize={3}
            initialNumToRender={1}
            maxToRenderPerBatch={2}
          />
        ) : null}
        {zoomed && !gone ? <ZoomBadge scale={zoom} bottom={16} /> : null}
      </View>

      {caption ? (
        <Text className="text-white text-body px-5 pt-3" numberOfLines={4}>
          {caption}
        </Text>
      ) : null}

      <View className="flex-row items-stretch justify-around px-2 pt-4 pb-2">
        <BarButton Icon={ReplyIcon} label="Reply" onPress={reply} disabled={gone} />
        <BarButton Icon={ForwardIcon} label="Forward" onPress={() => setForwarding(true)} disabled={gone || !allIn} />
        <BarButton
          // Saving…, then Saved from then on for a photo this phone has.
          Icon={savedHere && !saving ? CheckIcon : DownloadIcon}
          label={saving ? 'Saving…' : savedHere ? 'Saved' : 'Save'}
          onPress={() => void save()}
          disabled={gone || current?.status !== 'ready'}
          busy={saving}
        />
        <BarButton
          Icon={ImagesIcon}
          label="Add to album"
          onPress={() => setPicking(true)}
          disabled={gone || current?.status !== 'ready'}
        />
      </View>
      <ForwardSheet
        message={forwarding && message ? message : null}
        conversationId={conversationId}
        onClose={() => setForwarding(false)}
        onSent={(sent, skipped) => {
          setForwarding(false);
          toast(
            skipped > 0
              ? `Forwarded to ${sent} of ${sent + skipped} chats. The others can't take messages right now.`
              : `Forwarded to ${sent} chat${sent === 1 ? '' : 's'}`,
          );
        }}
      />

      <AlbumPickSheet visible={picking} busyId={addingTo} onClose={() => setPicking(false)} onPick={addTo} />
    </InsetFrame>
  );
}

function BarButton({
  Icon,
  label,
  onPress,
  disabled,
  busy,
}: {
  Icon: LucideIcon;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      className={`min-w-[72px] min-h-[52px] items-center justify-center gap-1 px-2 active:opacity-60 ${disabled ? 'opacity-50' : ''}`}
    >
      {busy ? <ActivityIndicator size="small" color={INK} /> : <Icon size={22} color={INK} />}
      <Text className="text-white text-meta font-semibold">{label}</Text>
    </Pressable>
  );
}
