import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { XIcon } from 'lucide-react-native';
import { IconButton } from '@/components/Button';
import { goBackOr } from '@/components/ScreenHeader';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

/**
 * The header of a form that makes something: close on the left, what it is in
 * the middle, and — when the form has one — the word that finishes it on the
 * right.
 *
 * These forms open from the bottom, as modals: making something is a task you
 * finish or abandon, not a place you go further into. The button that saves is
 * FormFooter's; `action` is for a step that is not the save. So they close with an
 * X rather than going back with an arrow. Each used to draw its own — an
 * arrow alone, an arrow in a card with a shadow, or an X — at three sizes.
 */
export function FormHeader({
  title,
  subtitle,
  onClose,
  action,
}: {
  title: string;
  subtitle?: string;
  /** Instead of simply leaving — for a form that asks first. */
  onClose?: () => void;
  action?: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    busy?: boolean;
    /** When the word alone does not say what: "Edit GCash". */
    accessibilityLabel?: string;
  };
}) {
  const { isDark } = useTheme();
  const off = !!action?.disabled;
  return (
    <View className={`min-h-[48px] flex-row items-center border-b border-border/40 px-2 ${subtitle ? 'py-2' : ''}`}>
      <IconButton icon={XIcon} label="Close" onPress={onClose ?? (() => goBackOr())} />
      <View className="flex-1 min-w-0 items-center px-2">
        <Text accessibilityRole="header" numberOfLines={1} className="text-foreground text-control font-bold">
          {title}
        </Text>
        {subtitle ? (
          <Text numberOfLines={1} className="text-muted-foreground text-meta">
            {subtitle}
          </Text>
        ) : null}
      </View>
      {action ? (
        <Pressable
          onPress={action.onPress}
          disabled={off || action.busy}
          accessibilityRole="button"
          accessibilityLabel={action.accessibilityLabel ?? action.label}
          accessibilityState={{ busy: !!action.busy, disabled: off }}
          className="min-h-[44px] min-w-[44px] px-2.5 items-center justify-center active:opacity-60"
        >
          {action.busy ? (
            <ActivityIndicator size="small" color={(isDark ? PALETTES.dark : PALETTES.light).primary} />
          ) : (
            <Text className={`text-body font-semibold ${off ? 'text-muted-foreground' : 'text-primary'}`}>{action.label}</Text>
          )}
        </Pressable>
      ) : (
        // Keeps the title centred when there is nothing on the right.
        <View className="w-[44px]" />
      )}
    </View>
  );
}
