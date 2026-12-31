/**
 * ⋯ (board 213): compare, copy, paste, save as preset, the guide and reset.
 * And "How editing works" (board 211), shown the first time the editor opens.
 */
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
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
  SparkleIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { AppSwitch } from '@/components/AppSwitch';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/ListRow';
import { SheetHeader } from '@/components/SheetHeader';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

export type MoreAction = 'compare' | 'histogram' | 'history' | 'copy' | 'paste' | 'preset' | 'guide' | 'reset';

export function MoreSheet({
  visible,
  pasteFrom,
  edited,
  histogram = false,
  asks,
  onAsks,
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
  /** Whether finding a mask on one of this phone's photos asks first (board 242). */
  asks: boolean;
  onAsks: (on: boolean) => void;
  onPick: (action: MoreAction) => void;
  onClose: () => void;
  onClosed?: () => void;
}) {
  // Only for somebody who chose "Don't ask again", who had no way back (board
  // 386). Turned on again it stays until the sheet has gone.
  const [askedBack, setAskedBack] = useState(false);
  const showAsks = !asks || askedBack;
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
    <BottomSheet
      visible={visible}
      onClose={onClose}
      onClosed={() => {
        setAskedBack(false);
        onClosed?.();
      }}
    >
      {rows.flatMap(({ action, label, detail, icon, tag, danger, off }) => [
        ...(action === 'guide' && showAsks
          ? [
              <ListRow
                key="asks"
                sheet
                icon={SparkleIcon}
                title="Ask before sending a photo to Virgo"
                note="To find the subject or sky in this phone’s photos"
                lines={2}
                trailing={
                  <AppSwitch
                    value={asks}
                    onValueChange={(on) => {
                      setAskedBack(true);
                      onAsks(on);
                    }}
                    accessibilityLabel="Ask before sending a photo to Virgo"
                    accessibilityHint="To find the subject or sky in this phone’s photos"
                  />
                }
              />,
            ]
          : []),
        <ListRow
          key={action}
          sheet
          icon={icon}
          title={label}
          note={detail}
          danger={danger}
          disabled={off}
          onPress={() => onPick(action)}
          accessibilityLabel={label}
          accessibilityHint={detail}
          trailing={
            tag ? (
              <View className="px-2 py-0.5 rounded-full bg-muted">
                <Text className="text-foreground text-eyebrow font-bold">{tag}</Text>
              </View>
            ) : undefined
          }
        />,
      ])}
    </BottomSheet>
  );
}

const STEPS: [string, string][] = [
  ['Start with a preset', 'A look made of many settings. Tap one to try it on this photo, then ✓ to keep it or ✕ to go back.'],
  ['Fine-tune with Light, Colour and Effects', 'Tap a slider’s name to see what it does. Double-tap a slider to put it back to zero.'],
  ['Change only part of the photo', 'Masks: brighten a face, darken the sky. Only the part you pick changes.'],
  ['Save when you like it', 'An album photo saves to the album as a new photo, or to this phone. A photo from your phone saves to your Photos.'],
];

export function IntroSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <SheetHeader title="How editing works" note="Your original is never changed. Close any time: your edits are kept." />
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 12 }}>
        {STEPS.map(([title, text], i) => (
          <View key={title} className="flex-row gap-3 py-2">
            <View className="w-7 h-7 rounded-full bg-muted items-center justify-center">
              <Text className="text-foreground text-meta font-bold">{i + 1}</Text>
            </View>
            <View className="flex-1 gap-0.5">
              <Text className="text-foreground text-body font-semibold">{title}</Text>
              <Text className="text-muted-foreground text-meta">{text}</Text>
            </View>
          </View>
        ))}
        <View className="flex-row gap-2.5 items-center mt-2 px-3 py-2.5 rounded-[14px] bg-muted">
          <HandIcon size={18} color={palette.primary} />
          <Text className="flex-1 text-foreground text-meta">Hold the photo to see the original. Undo, at the top, goes back one step.</Text>
        </View>
        <Button size="lg" label="Got it" onPress={onClose} className="mt-4" />
        <Text className="text-muted-foreground text-meta text-center pt-2">Shown once. It’s in ⋯ → How editing works.</Text>
      </ScrollView>
    </BottomSheet>
  );
}
