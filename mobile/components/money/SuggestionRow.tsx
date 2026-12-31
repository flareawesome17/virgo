import { memo } from 'react';
import { Text, View } from 'react-native';
import { BriefcaseIcon, UsersIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { bookingLabel, type MoneySuggestion } from '@/src/api';
import { Button } from '@/components/Button';
import { moneyDay, signedAmount } from '@/components/money/MoneyRow';

for (const Icon of [BriefcaseIcon, UsersIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * A booking Money offers to record: who, which job, the agreed amount, and
 * the two answers — record it, filled in, or "not this".
 */
export const SuggestionRow = memo(function SuggestionRow({
  suggestion,
  first,
  last,
  onRecord,
  onDismiss,
}: {
  suggestion: MoneySuggestion;
  first: boolean;
  last: boolean;
  onRecord: () => void;
  onDismiss: () => void;
}) {
  const income = suggestion.kind === 'income';
  const Icon = income ? BriefcaseIcon : UsersIcon;
  const when = suggestion.eventDate ? moneyDay(suggestion.eventDate) : 'No date set';

  return (
    <View
      className={`bg-card border-x border-b border-border/40 flex-row gap-3 px-4 py-3 ${first ? 'rounded-t-[20px] border-t' : ''} ${last ? 'rounded-b-[20px]' : ''}`}
    >
      <View className="w-10 h-10 rounded-xl bg-muted items-center justify-center">
        <Icon size={20} className="text-foreground" />
      </View>
      {/* The buttons share the name's column, so they start where it does. */}
      <View className="flex-1 min-w-0 gap-3">
        <View className="flex-row items-center gap-3 min-h-[40px]">
          <View className="flex-1 min-w-0">
            <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
              {income ? `From ${suggestion.counterparty}` : `To ${suggestion.counterparty}`}
            </Text>
            <Text className="text-muted-foreground text-meta mt-0.5" numberOfLines={1}>
              {bookingLabel(suggestion)} · {when}
            </Text>
          </View>
          {suggestion.amountMinor !== null ? (
            <Text
              className={`text-body font-semibold ${income ? 'text-success' : 'text-foreground'}`}
              style={{ fontVariant: ['tabular-nums'] }}
            >
              {signedAmount(suggestion.kind, suggestion.amountMinor)}
            </Text>
          ) : null}
        </View>
        <View className="flex-row gap-3">
          <Button
            size="sm"
            tone="quiet"
            label="Not this"
            accessibilityLabel={`Not this — don’t offer ${suggestion.postTitle} again`}
            onPress={onDismiss}
          />
          <Button
            size="sm"
            label="Record"
            accessibilityLabel={`Record ${income ? 'income from' : 'expense to'} ${suggestion.counterparty}`}
            onPress={onRecord}
          />
        </View>
      </View>
    </View>
  );
});
