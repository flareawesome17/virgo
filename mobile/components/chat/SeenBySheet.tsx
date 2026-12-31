import { useMemo } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/ListRow';
import { PersonFace } from '@/components/PersonFace';
import { SectionHeading } from '@/components/SectionHeading';
import { SheetHeader } from '@/components/SheetHeader';
import type { ConversationMessage, Participant } from '@/src/api';
import { useOpenDirectChat } from '@/src/hooks/useChat';
import { lastSeenLabel, usePresence } from '@/src/lib/presence-store';
import { toast } from '@/src/lib/toast';
import { chatError, firstNameOf, momentLabel } from './chat-words';
import { quoteLine } from './files/files-words';

const at = (iso: string | null) => (iso ? new Date(iso).getTime() : -1);

/**
 * Somebody who has not seen it: "Online", or when they were last around, kept
 * current by the socket, and a way to write to them.
 */
function WaitingRow({
  person,
  messaging,
  onMessage,
}: {
  person: Participant;
  /** Their chat is opening. */
  messaging: boolean;
  onMessage: () => void;
}) {
  const presence = usePresence(person.id);
  // The store answers "offline" for anyone it has not heard about, so the
  // fetched state stands until the socket says otherwise.
  const online = presence.online || (!presence.lastSeenAt && person.online === true);
  const lastSeenAt = presence.lastSeenAt ?? person.last_seen_at;
  return (
    <ListRow
      sheet
      lead={<PersonFace name={person.name} url={person.avatar_url} size={40} />}
      title={person.name}
      note={online ? 'Online' : lastSeenAt ? lastSeenLabel(lastSeenAt) : undefined}
      trailing={
        person.blocked_by_me ? undefined : (
          <Button
            size="sm"
            tone="quiet"
            label={`Message ${firstNameOf(person.name)}`}
            accessibilityLabel={`Message ${person.name}`}
            busy={messaging && 'Opening…'}
            onPress={onMessage}
          />
        )
      }
    />
  );
}

/**
 * Who has seen one of your messages in a group, by name.
 *
 * Worked out from each member's own receipts, the same as the ticks: seen is
 * read up to or past the moment it was sent; on their phone is delivered but
 * not read; and the rest it has not reached yet.
 */
export function SeenBySheet({
  message,
  others,
  onClose,
}: {
  message: ConversationMessage | null;
  /** Everyone in the chat but you. */
  others: readonly Participant[];
  onClose: () => void;
}) {
  const openDirect = useOpenDirectChat();

  const { seen, delivered, waiting } = useMemo(() => {
    const sent = message ? new Date(message.created_at).getTime() : 0;
    const seen: Participant[] = [];
    const delivered: Participant[] = [];
    const waiting: Participant[] = [];
    for (const p of others) {
      if (at(p.last_read_at) >= sent) seen.push(p);
      else if (at(p.last_delivered_at) >= sent) delivered.push(p);
      else waiting.push(p);
    }
    // Who saw it first, first.
    seen.sort((a, b) => at(a.last_read_at) - at(b.last_read_at));
    return { seen, delivered, waiting };
  }, [message, others]);

  const messageThem = (person: Participant) => {
    // One at a time.
    if (openDirect.isPending) return;
    openDirect.mutate(person.id, {
      onSuccess: ({ id }) => {
        onClose();
        router.push(`/chat/${id}`);
      },
      onError: (err) =>
        toast({ text: `Couldn't message ${firstNameOf(person.name)}. ${chatError(err)}`, icon: 'failed' }),
    });
  };

  const heading = (label: string, count: number) => (
    <SectionHeading quiet className="px-5 pt-3 pb-1">{`${label} · ${count}`}</SectionHeading>
  );

  const waitingRow = (p: Participant) => (
    <WaitingRow
      key={p.id}
      person={p}
      messaging={openDirect.isPending && openDirect.variables === p.id}
      onMessage={() => messageThem(p)}
    />
  );

  return (
    <BottomSheet visible={!!message} onClose={onClose}>
      <View className="pb-3" style={{ flexShrink: 1 }}>
        <SheetHeader title="Who's seen it" />
        {message?.body ? (
          // Not the header's own note, which would show a long message whole.
          <Text className="text-muted-foreground text-meta px-5 -mt-2.5 pb-1" numberOfLines={2}>
            {quoteLine(message)}
          </Text>
        ) : null}
        <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 4 }}>
          {seen.length > 0 ? (
            <>
              {heading('Seen', seen.length)}
              {seen.map((p) => (
                <ListRow
                  key={p.id}
                  sheet
                  lead={<PersonFace name={p.name} url={p.avatar_url} size={40} />}
                  title={p.name}
                  value={p.last_read_at ? momentLabel(p.last_read_at) : undefined}
                />
              ))}
            </>
          ) : null}
          {delivered.length > 0 ? (
            <>
              {heading('On their phone, not seen yet', delivered.length)}
              {delivered.map(waitingRow)}
            </>
          ) : null}
          {waiting.length > 0 ? (
            <>
              {heading('Not on their phone yet', waiting.length)}
              {waiting.map(waitingRow)}
            </>
          ) : null}
        </ScrollView>
      </View>
    </BottomSheet>
  );
}
