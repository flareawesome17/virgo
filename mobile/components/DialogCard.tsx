import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useShade } from '@/components/BottomSheet';
import { ToastInModal } from '@/components/ToastHost';
import { useModalKeyboard } from '@/src/lib/keyboard';
import { useWindowInsets } from '@/src/lib/window-insets';

/**
 * A question in the middle of what you were doing: a card at the top of the
 * screen over a dimmed page, with its buttons across the foot.
 *
 * At the top, because three of the four ask you to type and a card lower down
 * sits behind the keyboard: a modal is not moved out of its way on either
 * platform. The words scroll when they are longer than the screen, at a large
 * text size on a small phone; the buttons never do.
 *
 * ConfirmSheet, DeleteConfirmSheet and NameSheet are this with their own
 * middles. They were three copies.
 */
export function DialogCard({
  visible,
  title,
  message,
  onClose,
  buttons,
  children,
}: {
  visible: boolean;
  title: string;
  message?: string;
  /** A tap beside the card, or Android's back. Ignore it while something is under way. */
  onClose: () => void;
  /** Two Buttons: the quiet one first. */
  buttons: ReactNode;
  children?: ReactNode;
}) {
  // The window's: this covers the banners, which zero the top inset.
  const insets = useWindowInsets();
  const { height } = useWindowDimensions();
  const shade = useShade();
  useModalKeyboard(visible);
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View className="flex-1">
        <Pressable
          className="absolute inset-0"
          style={{ backgroundColor: shade }}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        {/* box-none: a tap beside the card falls through to the shade and closes it. */}
        <View pointerEvents="box-none" className="px-4" style={{ paddingTop: insets.top + 24 }}>
          <View
            className="bg-card rounded-3xl pt-5 pb-4"
            style={{ maxHeight: height - insets.top - insets.bottom - 48 }}
            accessibilityViewIsModal
          >
            <ScrollView
              style={{ flexGrow: 0, flexShrink: 1 }}
              contentContainerStyle={{ paddingHorizontal: 20 }}
              bounces={false}
              keyboardShouldPersistTaps="handled"
            >
              <Text className="text-foreground text-heading font-bold" accessibilityRole="header">
                {title}
              </Text>
              {message ? <Text className="text-muted-foreground text-body mt-1.5">{message}</Text> : null}
              {children ? <View className="mt-4">{children}</View> : null}
            </ScrollView>
            <View className="flex-row gap-3 mt-5 px-5">{buttons}</View>
          </View>
        </View>
      </View>
      <ToastInModal active={visible} />
    </Modal>
  );
}

/** Why it was refused, said on the card with everything still filled in. */
export function DialogError({ children }: { children: string }) {
  return (
    <View className="bg-destructive/10 rounded-[14px] px-3.5 py-2.5">
      <Text className="text-destructive text-body" accessibilityLiveRegion="polite">
        {children}
      </Text>
    </View>
  );
}
