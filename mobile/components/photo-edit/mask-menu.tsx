/**
 * A mask's ⋯ (board 247): Edit the rest too, Duplicate, Rename, Hide, the
 * overlay's colour, and Delete.
 */
import { Pressable, Text, View } from 'react-native';
import { ContrastIcon, CopyIcon, EyeIcon, EyeOffIcon, PaletteIcon, PencilIcon, Trash2Icon, type LucideIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { ListRow } from '@/components/ListRow';
import { SheetHeader } from '@/components/SheetHeader';
import { useTheme } from '@/src/hooks';
import type { Mask } from '@/src/lib/photo-edit/masks';
import type { OverlayColour } from '@/src/lib/photo-edit/skia-engine';
import { PALETTES } from '@/theme';

export type MaskMenuAction = 'rest' | 'duplicate' | 'rename' | 'hide' | 'delete';

const SWATCHES: { colour: OverlayColour; label: string; fill: string }[] = [
  { colour: 'red', label: 'Red', fill: '#E64646' },
  { colour: 'green', label: 'Green', fill: '#2FB36B' },
  { colour: 'blue', label: 'Blue', fill: '#3B7BF0' },
  { colour: 'bw', label: 'Black and white: the mask itself', fill: '#000000' },
];

/** A mask's name, at most what masks.ts keeps. */
export const MASK_NAME_MAX = 60;

export function MaskMenuSheet({
  mask,
  full,
  overlay,
  onOverlay,
  onPick,
  onClose,
  onClosed,
}: {
  /** The mask whose menu is open; null hides the sheet. */
  mask: Mask | null;
  /** The photo has as many masks as it can: no Edit the rest or Duplicate. */
  full: boolean;
  overlay: OverlayColour;
  onOverlay: (colour: OverlayColour) => void;
  onPick: (action: MaskMenuAction) => void;
  onClose: () => void;
  onClosed?: () => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const rows: { action: MaskMenuAction; label: string; detail?: string; icon: LucideIcon; off?: boolean }[] = mask
    ? [
        {
          action: 'rest',
          label: 'Edit the rest too',
          detail: full ? 'A photo can have 8 masks' : `A second mask for everything outside ${mask.name}, with its own sliders`,
          icon: ContrastIcon,
          off: full,
        },
        { action: 'duplicate', label: 'Duplicate', detail: full ? 'A photo can have 8 masks' : 'The same outline and sliders, to change on their own', icon: CopyIcon, off: full },
        { action: 'rename', label: 'Rename', icon: PencilIcon },
        { action: 'hide', label: mask.off ? 'Show' : 'Hide', detail: mask.off ? 'Its change is back on the photo' : 'Kept, but its change is taken off the photo', icon: mask.off ? EyeIcon : EyeOffIcon },
      ]
    : [];
  return (
    <BottomSheet visible={!!mask} onClose={onClose} onClosed={onClosed}>
      <SheetHeader title={mask?.name ?? ''} />
      {rows.map(({ action, label, detail, icon, off }) => (
        <ListRow key={action} sheet icon={icon} title={label} note={detail} disabled={off} onPress={() => onPick(action)} accessibilityLabel={label} accessibilityHint={detail} />
      ))}
      {/* Not a ListRow: that is one thing to a screen reader, and here each colour is its own. */}
      <View className="flex-row items-center gap-3 min-h-[52px] px-5">
        <PaletteIcon size={20} color={palette.secondaryForeground} />
        <Text className="flex-1 text-foreground text-body font-semibold">Overlay</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="Overlay colour" className="flex-row gap-2.5">
          {SWATCHES.map(({ colour, label, fill }) => {
            const on = overlay === colour;
            return (
              <Pressable className="active:opacity-60"
                key={colour}
                onPress={() => onOverlay(colour)}
                accessibilityRole="radio"
                accessibilityLabel={label}
                accessibilityState={{ checked: on }}
                hitSlop={{ top: 7, bottom: 7, left: 4, right: 4 }}
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 15,
                  overflow: 'hidden',
                  flexDirection: 'row',
                  borderWidth: on ? 2 : 1,
                  borderColor: on ? palette.foreground : 'rgba(127,127,127,0.35)',
                }}
              >
                {colour === 'bw' ? (
                  <>
                    <View style={{ flex: 1, backgroundColor: '#000000' }} />
                    <View style={{ flex: 1, backgroundColor: '#FFFFFF' }} />
                  </>
                ) : (
                  <View style={{ flex: 1, backgroundColor: fill }} />
                )}
              </Pressable>
            );
          })}
        </View>
      </View>
      <ListRow sheet danger icon={Trash2Icon} title="Delete mask" onPress={() => onPick('delete')} accessibilityLabel={`Delete ${mask?.name ?? 'mask'}`} />
    </BottomSheet>
  );
}
