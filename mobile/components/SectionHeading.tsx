import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { TextButton } from '@/components/Button';

/**
 * The heading over a part of a page: "When", "Your packages".
 *
 * One look for all of them. They were small capitals here, muted semibold
 * there and body bold elsewhere, and about half were only text to a screen
 * reader, which moves through a page by its headings.
 *
 * `action` is where the rest of it is ("See all"), at the right.
 */
export function SectionHeading({
  children,
  note,
  action,
  right,
  quiet,
  className = '',
  accessibilityLabel,
}: {
  children: string;
  /** A line under it: what belongs here. */
  note?: string;
  action?: { label: string; onPress: () => void; accessibilityLabel?: string };
  /** Something else at the right: a count, a control. */
  right?: ReactNode;
  /** Over a group inside a list or a sheet, under a heading of its own: "Today", "Share". */
  quiet?: boolean;
  className?: string;
  /** When the words alone would be read oddly: "5 comments" for "Comments 5". */
  accessibilityLabel?: string;
}) {
  return (
    <View className={`flex-row items-center gap-3 ${className}`}>
      <View className="flex-1 min-w-0">
        <Text
          accessibilityRole="header"
          accessibilityLabel={accessibilityLabel}
          className={quiet ? 'text-muted-foreground text-meta font-semibold' : 'text-foreground text-heading font-bold'}
        >
          {children}
        </Text>
        {note ? <Text className="text-muted-foreground text-meta">{note}</Text> : null}
      </View>
      {right}
      {action ? (
        // 44 to the finger without making the heading's line that tall.
        <TextButton small className="-my-3" {...action} />
      ) : null}
    </View>
  );
}
