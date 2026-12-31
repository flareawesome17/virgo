import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { StarIcon } from 'lucide-react-native';
import type { SupportTicket } from '@/src/api';
import { Button, TextButton } from '@/components/Button';
import { FormCard, FormInput, FormSaveError } from '@/components/Form';
import { useRateTicket, useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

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
      <View className="mt-4">
        <FormCard>
          <View className="p-4">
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
              <TextButton
                small
                label="Change"
                accessibilityLabel="Change your rating"
                onPress={() => {
                  setStars(ticket.rating ?? 0);
                  setComment(ticket.rating_comment ?? '');
                  setEditing(true);
                }}
                className="-my-3"
              />
            </View>
            {ticket.rating_comment ? (
              <Text className="mt-1.5 text-meta text-muted-foreground">
                “{ticket.rating_comment}”
              </Text>
            ) : null}
          </View>
        </FormCard>
      </View>
    );
  }

  return (
    <View className="mt-4">
      <FormCard>
        <View className="gap-3 p-4">
          <View>
            <Text className="text-body font-semibold text-foreground" accessibilityRole="header">
              How did we do?
            </Text>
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
            <FormInput
              value={comment}
              onChangeText={setComment}
              multiline
              maxLength={1000}
              placeholder="Anything you'd like to add? (optional)"
              accessibilityLabel="Anything you'd like to add? Optional"
            />
          )}
          {rate.isError && <FormSaveError error={rate.error} title="Couldn't send it" />}
          <View className="flex-row gap-3">
            {editing && (
              <Button tone="quiet" label="Cancel" onPress={() => setEditing(false)} className="flex-1" />
            )}
            <Button
              label="Send"
              busy={rate.isPending && 'Sending…'}
              disabled={!stars}
              onPress={() =>
                rate.mutate({ rating: stars, comment }, { onSuccess: () => setEditing(false) })
              }
              className={editing ? 'flex-1' : ''}
            />
          </View>
        </View>
      </FormCard>
    </View>
  );
}
