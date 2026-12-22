import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { StarIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import type { SupportTicket } from '@/src/api';
import { usePlaceholderColor } from '@/components/Form';
import { useRateTicket, useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

const interop = { className: { target: 'style', nativeStyleToProp: { color: true } } } as const;
cssInterop(StarIcon, interop);

const LABEL: Record<number, string> = {
  1: 'Very poor',
  2: 'Poor',
  3: 'Okay',
  4: 'Good',
  5: 'Great',
};

/**
 * "How did we do?" under a resolved or closed request.
 *
 * Asked only then: mid-conversation a rating would score help that has not
 * finished. Once given it reads back as thanks, with a way to change it.
 * The stars pass their colour as `fill` outright — `currentColor` draws them
 * hollow on a device.
 */
export function RateTicket({ ticket }: { ticket: SupportTicket }) {
  const rate = useRateTicket(ticket.id);
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const placeholder = usePlaceholderColor();
  // A filled star in the brand ink; an empty one in the quiet ink, which
  // still shows its outline against the card.
  const starOn = palette.primary;
  const starOff = palette.mutedForeground;
  const [editing, setEditing] = useState(false);
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');

  if (ticket.status !== 'resolved' && ticket.status !== 'closed') return null;

  if (ticket.rating && !editing) {
    return (
      <View className="mt-4 rounded-xl border border-border p-4">
        <View className="flex-row items-center gap-2">
          <View
            className="flex-row"
            accessible
            accessibilityLabel={`You rated this ${ticket.rating} out of 5`}
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <StarIcon
                key={n}
                size={15}
                color={n <= (ticket.rating ?? 0) ? starOn : starOff}
                fill={n <= (ticket.rating ?? 0) ? starOn : 'transparent'}
              />
            ))}
          </View>
          <Text className="flex-1 text-meta text-foreground">
            Thanks — you rated this {ticket.rating} out of 5.
          </Text>
          <Pressable className="active:opacity-60"
            onPress={() => {
              setStars(ticket.rating ?? 0);
              setComment(ticket.rating_comment ?? '');
              setEditing(true);
            }}
            accessibilityRole="button"
            hitSlop={8}
          >
            <Text className="text-meta font-semibold text-primary">
              Change
            </Text>
          </Pressable>
        </View>
        {ticket.rating_comment ? (
          <Text className="mt-1.5 text-meta text-muted-foreground">
            “{ticket.rating_comment}”
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <View className="mt-4 gap-3 rounded-xl border border-border p-4">
      <View>
        <Text className="text-body font-semibold text-foreground">How did we do?</Text>
        <Text className="mt-0.5 text-meta text-muted-foreground">
          Your answer goes to the support team.
        </Text>
      </View>
      <View className="flex-row items-center" accessibilityRole="radiogroup">
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            key={n}
            onPress={() => setStars(n)}
            accessibilityRole="radio"
            accessibilityState={{ checked: stars === n }}
            accessibilityLabel={`${n} out of 5, ${LABEL[n].toLowerCase()}`}
            hitSlop={4}
            className="p-1 active:opacity-60"
          >
            <StarIcon
              size={30}
              color={n <= stars ? starOn : starOff}
              fill={n <= stars ? starOn : 'transparent'}
            />
          </Pressable>
        ))}
        {stars > 0 && (
          <Text className="ml-2 text-meta text-muted-foreground">{LABEL[stars]}</Text>
        )}
      </View>
      {stars > 0 && (
        <TextInput
          value={comment}
          onChangeText={setComment}
          multiline
          maxLength={1000}
          placeholder="Anything you'd like to add? (optional)"
          placeholderTextColor={placeholder}
          className="min-h-16 rounded-lg border border-input px-3 py-2.5 text-body text-foreground"
          style={{ textAlignVertical: 'top' }}
        />
      )}
      {rate.isError && (
        <Text className="text-meta text-destructive">
          That did not send. Check your connection and try again.
        </Text>
      )}
      <View className="flex-row items-center gap-2">
        <Pressable
          disabled={!stars || rate.isPending}
          onPress={() =>
            rate.mutate({ rating: stars, comment }, { onSuccess: () => setEditing(false) })
          }
          accessibilityRole="button"
          style={{ opacity: !stars || rate.isPending ? 0.5 : 1 }}
          className="rounded-xl px-4 py-2.5 bg-action active:opacity-60"
        >
          <Text className="text-meta font-bold text-action-foreground">
            {rate.isPending ? 'Sending…' : 'Send'}
          </Text>
        </Pressable>
        {editing && (
          <Pressable onPress={() => setEditing(false)} accessibilityRole="button" className="px-3 py-2.5 active:opacity-60">
            <Text className="text-meta font-semibold text-muted-foreground">Cancel</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}
