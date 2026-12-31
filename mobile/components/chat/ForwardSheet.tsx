import { useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ForwardIcon, XIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, IconButton } from '@/components/Button';
import { LoadFailed } from '@/components/LoadFailed';
import { PickRow } from '@/components/PickRow';
import { SearchField } from '@/components/SearchField';
import { SectionHeading } from '@/components/SectionHeading';
import { SheetHeader } from '@/components/SheetHeader';
import { RowsSkeleton } from '@/components/Skeleton';
import { isStorageFull, MAX_FORWARD_TARGETS, type ConversationMessage } from '@/src/api';
import { useConversations, useForwardMessage } from '@/src/hooks/useChat';
import { toast } from '@/src/lib/toast';
import { ChatAvatar } from './ChatAvatar';
import { chatError } from './chat-words';
import { alertStorageFull, quoteLine } from './files/files-words';

cssInterop(ForwardIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/**
 * Forward: the message quoted at the top, your chats to pick from, and one
 * button that sends it to each — as your own message, marked Forwarded.
 *
 * Up to five at once, as the server allows. The chats are the list you
 * already have, searched by name here rather than on the server: forwarding
 * is to somebody, not to something somebody said.
 */
export function ForwardSheet({
  message,
  conversationId,
  onClose,
  onSent,
}: {
  message: ConversationMessage | null;
  conversationId: string;
  onClose: () => void;
  /** With how many it went to, and how many couldn’t take it. */
  onSent: (sent: number, skipped: number) => void;
}) {
  // Not closed by a swipe or the shade while it is sending: the answer is
  // what says how many it reached.
  const [busy, setBusy] = useState(false);
  return (
    <BottomSheet visible={!!message} onClose={onClose} dismissible={!busy}>
      {/* Only while open, so the list is not fetched for a sheet nobody opened. */}
      {message ? (
        <ForwardContent
          message={message}
          conversationId={conversationId}
          onClose={onClose}
          onSent={onSent}
          onBusy={setBusy}
        />
      ) : null}
    </BottomSheet>
  );
}

function ForwardContent({
  message,
  conversationId,
  onClose,
  onSent,
  onBusy,
}: {
  message: ConversationMessage;
  conversationId: string;
  onClose: () => void;
  onSent: (sent: number, skipped: number) => void;
  onBusy: (busy: boolean) => void;
}) {

  const { conversations, loadingFirst, loadFailed, refetch } = useConversations();
  const forward = useForwardMessage(conversationId);
  useEffect(() => {
    onBusy(forward.isPending);
    return () => onBusy(false);
  }, [forward.isPending, onBusy]);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [forId, setForId] = useState<string | null>(null);
  // Each message starts afresh.
  if (message.id !== forId) {
    setForId(message.id);
    setPicked([]);
    setSearch('');
  }

  const chats = useMemo(() => {
    const q = search.trim().toLowerCase();
    return conversations.filter(
      (c) => c.id !== conversationId && (!q || c.title.toLowerCase().includes(q)),
    );
  }, [conversations, conversationId, search]);

  const full = picked.length >= MAX_FORWARD_TARGETS;
  const toggle = (id: string) =>
    setPicked((now) =>
      now.includes(id) ? now.filter((p) => p !== id) : now.length >= MAX_FORWARD_TARGETS ? now : [...now, id],
    );

  const send = () => {
    if (picked.length === 0 || forward.isPending) return;
    forward.mutate(
      { messageId: message.id, targetIds: picked },
      {
        onSuccess: ({ sent, skipped }) => onSent(sent, skipped),
        onError: (err) => {
          // Photos, a file and a voice note go on as your own copies, so they need room.
          if (isStorageFull(err)) alertStorageFull();
          else toast({ text: `Couldn't forward it. ${chatError(err)}`, icon: 'failed' });
        },
      },
    );
  };

  const count = picked.length;

  return (
    <View style={{ flexShrink: 1 }}>
      <SheetHeader
        title="Forward to"
        right={<IconButton icon={XIcon} label="Close" onPress={onClose} disabled={forward.isPending} />}
      />

      {/* What is going. */}
      <View className="mx-5 mb-3 p-3 rounded-[14px] bg-background flex-row items-start gap-2.5">
        <ForwardIcon size={17} className="text-muted-foreground" style={{ marginTop: 2 }} />
        <Text className="flex-1 text-secondary-foreground text-body" numberOfLines={3}>
          {quoteLine(message)}
        </Text>
      </View>

      <SearchField value={search} onChangeText={setSearch} placeholder="Search chats" className="mx-5" />

      <SectionHeading quiet className="px-5 pt-4 pb-1">
        {search.trim() ? 'Chats' : 'Recent'}
      </SectionHeading>

      <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled">
        {loadingFirst ? (
          <RowsSkeleton count={4} label="Loading your chats" />
        ) : loadFailed && chats.length === 0 ? (
          <LoadFailed what="your chats" onRetry={() => refetch()} compact />
        ) : chats.length === 0 ? (
          <Text className="px-5 py-8 text-muted-foreground text-meta text-center">
            {search.trim() ? `No chats called “${search.trim()}”.` : 'No other chats yet.'}
          </Text>
        ) : (
          chats.map((c) => {
            const on = picked.includes(c.id);
            return (
              <PickRow
                key={c.id}
                many
                bare
                className="px-5"
                lead={<ChatAvatar name={c.title} url={c.avatarUrl} size={40} group={c.isGroup} />}
                title={c.title}
                note={c.isGroup ? `${c.participantCount} people` : undefined}
                on={on}
                disabled={!on && full}
                locked={forward.isPending}
                onPress={() => toggle(c.id)}
              />
            );
          })
        )}
      </ScrollView>

      <View className="px-5 pt-3 pb-3 gap-2 border-t border-border/40">
        <Text className="text-muted-foreground text-meta">
          {full
            ? `Up to ${MAX_FORWARD_TARGETS} chats at a time. Sent as your own message, marked Forwarded`
            : 'Sent as your own message, marked Forwarded'}
          {message.kind === 'photos'
            ? '. Your own copies go, and count toward your storage'
            : message.kind === 'file' || message.kind === 'voice'
              ? '. Your own copy goes, and counts toward your storage'
              : ''}
        </Text>
        <Button
          size="lg"
          label={count === 0 ? 'Pick a chat' : `Send to ${count} chat${count === 1 ? '' : 's'}`}
          onPress={send}
          disabled={count === 0}
          busy={forward.isPending && 'Sending…'}
        />
      </View>
    </View>
  );
}
