import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { ChevronDownIcon, XIcon } from 'lucide-react-native';
import { IconButton } from '@/components/Button';
import { SCRIM } from '@/theme';

/**
 * The bar over a full-screen photo or film: an X on the left, what this is in
 * the middle, and up to two IconButtons on the right.
 *
 * There were six, closing with an X, an arrow or a chevron, on the left or on
 * the right. A photo is something you look at and put away, so it closes, and
 * always from the same corner.
 *
 * A player that goes on playing is not closed but put away: `minimises` draws an
 * arrow down in that corner instead, so an X always means it stops.
 *
 * Always dark, whatever the theme: it lies over a picture. `top` is the safe
 * area to keep clear of, the window's own when it is in a <Modal>.
 */
export function ViewerBar({
  title,
  detail,
  onClose,
  minimises,
  closeLabel = minimises ? 'Minimise' : 'Close',
  right,
  top = 0,
  solid,
}: {
  title?: string;
  detail?: string;
  onClose: () => void;
  /** What is playing carries on in a small bar. */
  minimises?: boolean;
  closeLabel?: string;
  /** IconButtons with `color="#FFFFFF"`. */
  right?: ReactNode;
  top?: number;
  /** Over a black page rather than over the picture. */
  solid?: boolean;
}) {
  return (
    <View className="px-2 pb-1" style={{ paddingTop: top + 4, backgroundColor: solid ? undefined : `${SCRIM}8C` }}>
      <View className="min-h-[44px] flex-row items-center">
        <IconButton icon={minimises ? ChevronDownIcon : XIcon} color="#FFFFFF" label={closeLabel} onPress={onClose} />
        <View className="flex-1 min-w-0 items-center px-1">
          {title ? (
            <Text accessibilityRole="header" numberOfLines={1} className="text-white text-body font-semibold">
              {title}
            </Text>
          ) : null}
          {detail ? (
            <Text numberOfLines={1} className="text-white/70 text-meta">
              {detail}
            </Text>
          ) : null}
        </View>
        {/* As wide as the X, so the title stays in the middle. */}
        <View className="min-w-[44px] flex-row justify-end">{right}</View>
      </View>
    </View>
  );
}
