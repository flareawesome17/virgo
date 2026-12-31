import { useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { FilterChip } from '@/components/FilterChip';
import { ListRow } from '@/components/ListRow';
import { PersonFace } from '@/components/PersonFace';
import { SheetHeader } from '@/components/SheetHeader';
import {
  groupReactions,
  REACTION_EMOJI,
  REACTION_LABEL,
  type ConversationMessage,
  type Participant,
  type ReactionKey,
} from '@/src/api';
import { PAGE_MARGIN } from '@/src/lib/layout';
import { quoteLine } from './files/files-words';

/**
 * Who reacted to a message, and with what: All, or one kind at a time.
 *
 * Read from the message as the thread holds it, so a reaction arriving while
 * it is open shows here too. Names come from the chat's members; somebody
 * who has since left is still counted.
 */
export function ReactionsSheet({
  message,
  participants,
  myId,
  onClose,
}: {
  message: ConversationMessage | null;
  participants: readonly Participant[];
  myId: string | undefined;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<ReactionKey | 'all'>('all');
  const [forId, setForId] = useState<string | null>(null);
  // A new message starts on All.
  if ((message?.id ?? null) !== forId) {
    setForId(message?.id ?? null);
    setFilter('all');
  }

  const reactions = useMemo(() => message?.reactions ?? [], [message?.reactions]);
  const groups = useMemo(() => groupReactions(message?.reactions, myId), [message?.reactions, myId]);
  const people = useMemo(() => new Map(participants.map((p) => [p.id, p])), [participants]);
  // The kind picked can run out while the sheet is open.
  const shownFilter = filter !== 'all' && !groups.some((g) => g.reaction === filter) ? 'all' : filter;
  // Yours first, then in the order they came.
  const rows = useMemo(
    () =>
      reactions
        .filter((r) => REACTION_EMOJI[r.reaction] && (shownFilter === 'all' || r.reaction === shownFilter))
        .slice()
        .sort((a, b) => Number(b.userId === myId) - Number(a.userId === myId)),
    [reactions, shownFilter, myId],
  );

  const chip = (key: ReactionKey | 'all', label: string, count: number, name: string) => (
    <FilterChip
      key={key}
      label={label}
      total={count}
      on={shownFilter === key}
      onPress={() => setFilter(key)}
      accessibilityLabel={`${name}, ${count}`}
    />
  );

  return (
    <BottomSheet visible={!!message} onClose={onClose}>
      <View className="pb-3" style={{ flexShrink: 1 }}>
        <SheetHeader title="Reactions" />
        {message?.body ? (
          // Not the header's own note, which would show a long message whole.
          <Text className="text-muted-foreground text-meta px-5 -mt-2.5 pb-3" numberOfLines={1}>
            {quoteLine(message)}
          </Text>
        ) : null}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingHorizontal: PAGE_MARGIN, paddingVertical: 6 }}
          style={{ flexGrow: 0, flexShrink: 0 }}
        >
          {chip('all', 'All', reactions.length, 'All')}
          {groups.map((g) => chip(g.reaction, REACTION_EMOJI[g.reaction], g.count, REACTION_LABEL[g.reaction]))}
        </ScrollView>

        <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 4 }}>
          {rows.map((r) => {
            const person = people.get(r.userId);
            const you = r.userId === myId;
            const name = you ? 'You' : (person?.name ?? 'Someone who left');
            return (
              // Read as one: the emoji alone is not what the reaction is called.
              <View key={r.userId} accessible accessibilityLabel={`${name}, ${REACTION_LABEL[r.reaction]}`}>
                <ListRow
                  sheet
                  lead={<PersonFace name={person?.name ?? name} url={person?.avatar_url} size={40} />}
                  title={name}
                  trailing={
                    <Text maxFontSizeMultiplier={1.3} className="text-title">
                      {REACTION_EMOJI[r.reaction]}
                    </Text>
                  }
                />
              </View>
            );
          })}
        </ScrollView>

        <Text className="text-muted-foreground text-meta px-5 pt-2">
          A ringed reaction is yours. Tap it on the message to take it back.
        </Text>
      </View>
    </BottomSheet>
  );
}
