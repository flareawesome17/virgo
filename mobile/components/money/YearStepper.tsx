import { Text, View } from 'react-native';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react-native';
import { IconButton } from '@/components/Button';

/** ‹ 2026 ›, from the first year there can be anything to the one we are in. */
export function YearStepper({
  year,
  first,
  last,
  onChange,
}: {
  year: number;
  first: number;
  last: number;
  onChange: (year: number) => void;
}) {
  return (
    <View className="flex-row items-center gap-2">
      <IconButton
        icon={ChevronLeftIcon}
        label="Previous year"
        filled
        disabled={year <= first}
        onPress={() => onChange(Math.max(first, year - 1))}
      />
      <Text className="flex-1 text-center text-foreground text-heading font-bold" accessibilityRole="header">
        {year}
      </Text>
      <IconButton
        icon={ChevronRightIcon}
        label="Next year"
        filled
        disabled={year >= last}
        onPress={() => onChange(Math.min(last, year + 1))}
      />
    </View>
  );
}
