/**
 * ⋯ (board 213): compare, copy, paste, save as preset, the guide and reset.
 * And "How editing works" (board 211), shown the first time the editor opens.
 */
import { Pressable, ScrollView, Text, View } from 'react-native';
import {
  ClipboardPasteIcon,
  Columns2Icon,
  CopyIcon,
  HandIcon,
  HistoryIcon,
  ChartColumnIcon,
  CircleHelpIcon,
  PlusIcon,
  RotateCcwIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

export type MoreAction = 'compare' | 'histogram' | 'history' | 'copy' | 'paste' | 'preset' | 'guide' | 'reset';

export function MoreSheet({
  visible,
  pasteFrom,
  edited,
  histogram = false,
  onPick,
  onClose,
  onClosed,
}: {
  /** Whether the histogram is over the photo now. */
  histogram?: boolean;
  visible: boolean;
  /** The photo whose edits Paste would bring, or null with nothing copied. */
  pasteFrom: string | null;
  /** Whether this photo has any edit, for Copy, Save as preset and Reset. */
  edited: boolean;
  onPick: (action: MoreAction) => void;
  onClose: () => void;
  onClosed?: () => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const rows: { action: MoreAction; label: string; detail: string; icon: LucideIcon; tag?: string; danger?: boolean; off?: boolean }[] = [
    { action: 'compare', label: 'Before and after', detail: 'Side by side with a line you drag', icon: Columns2Icon, tag: 'New' },
    { action: 'histogram', label: histogram ? 'Hide the histogram' : 'Histogram', detail: 'Over the photo, with clipping shown', icon: ChartColumnIcon },
    { action: 'history', label: 'History and versions', detail: 'Go back to any step, or keep a look under a name', icon: HistoryIcon },
    { action: 'copy', label: 'Copy edits', detail: edited ? 'Choose what to copy, then paste on other photos' : 'Nothing to copy yet', icon: CopyIcon, off: !edited },
    { action: 'paste', label: 'Paste edits', detail: pasteFrom ? `From ${pasteFrom}` : 'Copy edits on another photo first', icon: ClipboardPasteIcon, off: !pasteFrom },
    { action: 'preset', label: 'Save as preset', detail: edited ? 'Pick which settings it carries' : 'Make an edit first', icon: PlusIcon, off: !edited },
    { action: 'guide', label: 'How editing works', detail: 'The four steps, again', icon: CircleHelpIcon },
    { action: 'reset', label: 'Reset all edits', detail: 'Back to the original. You can undo it.', icon: RotateCcwIcon, danger: true, off: !edited },
  ];
  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <View style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
        {rows.map(({ action, label, detail, icon: Icon, tag, danger, off }) => (
          <Pressable
            key={action}
            onPress={() => onPick(action)}
            disabled={off}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled: !!off }}
            accessibilityHint={detail}
            className="flex-row items-center gap-3.5 min-h-[56px] px-2 rounded-xl active:bg-muted"
            style={{ opacity: off ? 0.45 : 1 }}
          >
            <Icon size={21} color={danger ? palette.destructive : palette.foreground} />
            <View className="flex-1 py-1.5">
              <View className="flex-row items-center gap-2">
                <Text className={`text-[15px] font-semibold leading-5 ${danger ? 'text-destructive' : 'text-foreground'}`}>{label}</Text>
                {tag && (
                  <View className="px-1.5 py-px rounded-md bg-primary">
                    <Text className="text-primary-foreground text-[10px] font-bold uppercase">{tag}</Text>
                  </View>
                )}
              </View>
              <Text numberOfLines={1} className="text-muted-foreground text-[13px] leading-[18px]">
                {detail}
              </Text>
            </View>
          </Pressable>
        ))}
      </View>
    </BottomSheet>
  );
}

const STEPS: [string, string][] = [
  ['Start with a preset', 'A look made of many settings. Tap one to try it on this photo, then ✓ to keep it or ✕ to go back.'],
  ['Fine-tune with Light, Colour and Effects', 'Tap a slider’s name to see what it does. Double-tap a slider to put it back to zero.'],
  ['Change only part of the photo', 'Masks: brighten a face, darken the sky. Only the part you pick changes.'],
  ['Save when you like it', 'An album photo saves to the album, as a new copy or in place of the original. A photo from your phone saves to your Photos.'],
];

export function IntroSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 12 }}>
        <Text accessibilityRole="header" className="text-foreground text-[20px] leading-[26px] font-extrabold pt-1">
          How editing works
        </Text>
        <Text className="text-muted-foreground text-[13px] leading-[18px] pt-0.5 pb-2">Your original is never changed. Close any time: your edits are kept.</Text>
        {STEPS.map(([title, text], i) => (
          <View key={title} className="flex-row gap-3 py-2">
            <View className="w-7 h-7 rounded-full bg-primary items-center justify-center">
              <Text className="text-primary-foreground text-sm font-extrabold">{i + 1}</Text>
            </View>
            <View className="flex-1 gap-0.5">
              <Text className="text-foreground text-[15px] leading-5 font-bold">{title}</Text>
              <Text className="text-muted-foreground text-[13px] leading-[18px]">{text}</Text>
            </View>
          </View>
        ))}
        <View className="flex-row gap-2.5 items-center mt-2 px-3 py-2.5 rounded-xl bg-muted">
          <HandIcon size={18} color={palette.primary} />
          <Text className="flex-1 text-foreground text-[13px] leading-[18px]">Hold the photo to see the original. Undo, at the top, goes back one step.</Text>
        </View>
        <Pressable onPress={onClose} accessibilityRole="button" className="h-[50px] mt-4 rounded-[14px] bg-action items-center justify-center active:opacity-85">
          <Text className="text-action-foreground text-[15px] font-bold">Got it</Text>
        </Pressable>
        <Text className="text-muted-foreground text-xs leading-4 text-center pt-2">Shown once. It’s in ⋯ → How editing works.</Text>
      </ScrollView>
    </BottomSheet>
  );
}
