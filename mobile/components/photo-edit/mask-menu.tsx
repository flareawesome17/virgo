/**
 * A mask's ⋯ (board 247): Edit the rest too, Duplicate, Rename, Hide, the
 * overlay's colour, and Delete. And the sheet that renames it.
 */
import { useEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { ContrastIcon, CopyIcon, EyeIcon, EyeOffIcon, PaletteIcon, PencilIcon, Trash2Icon, type LucideIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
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
  const rows: { action: MaskMenuAction; label: string; detail?: string; icon: LucideIcon; danger?: boolean; off?: boolean }[] = mask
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
      <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
        <Text accessibilityRole="header" numberOfLines={1} className="text-foreground text-[19px] font-bold px-1 pt-1 pb-1">
          {mask?.name ?? ''}
        </Text>
        {rows.map(({ action, label, detail, icon: Icon, off }) => (
          <Pressable
            key={action}
            onPress={() => onPick(action)}
            disabled={off}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={detail}
            accessibilityState={{ disabled: !!off }}
            className="flex-row items-center gap-3.5 min-h-[54px] px-1 rounded-xl active:bg-muted"
            style={{ opacity: off ? 0.45 : 1 }}
          >
            <View className="w-9 h-9 rounded-[10px] bg-muted items-center justify-center">
              <Icon size={18} color={palette.foreground} />
            </View>
            <View className="flex-1 py-1">
              <Text className="text-foreground text-[15px] font-semibold leading-5">{label}</Text>
              {detail ? <Text className="text-muted-foreground text-[12px] leading-4">{detail}</Text> : null}
            </View>
          </Pressable>
        ))}
        <View className="flex-row items-center gap-3.5 min-h-[54px] px-1">
          <View className="w-9 h-9 rounded-[10px] bg-muted items-center justify-center">
            <PaletteIcon size={18} color={palette.foreground} />
          </View>
          <Text className="flex-1 text-foreground text-[15px] font-semibold">Overlay</Text>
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
                  hitSlop={4}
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
        <Pressable
          onPress={() => onPick('delete')}
          accessibilityRole="button"
          accessibilityLabel={`Delete ${mask?.name ?? 'mask'}`}
          className="flex-row items-center gap-3.5 min-h-[54px] px-1 rounded-xl active:bg-muted"
        >
          <View className="w-9 h-9 rounded-[10px] bg-muted items-center justify-center">
            <Trash2Icon size={18} color={palette.destructive} />
          </View>
          <Text className="flex-1 text-destructive text-[15px] font-semibold">Delete mask</Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}

export function MaskRenameSheet({ mask, onSave, onClose }: { mask: Mask | null; onSave: (mask: Mask, name: string) => void; onClose: () => void }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [name, setName] = useState('');
  useEffect(() => {
    if (mask) setName(mask.name);
  }, [mask]);
  const ready = !!mask && name.trim().length > 0 && name.trim() !== mask.name;
  const submit = () => {
    if (!mask || !ready) return;
    onSave(mask, name.trim().slice(0, MASK_NAME_MAX));
    onClose();
  };
  return (
    <BottomSheet visible={!!mask} onClose={onClose}>
      <View style={{ paddingHorizontal: 20, paddingBottom: 12 }}>
        <Text accessibilityRole="header" className="text-foreground text-[17px] leading-6 font-bold pt-1 pb-3">
          Rename mask
        </Text>
        <TextInput
          value={name}
          onChangeText={setName}
          autoFocus
          selectTextOnFocus
          maxLength={MASK_NAME_MAX}
          placeholderTextColor={palette.mutedForeground}
          returnKeyType="done"
          onSubmitEditing={submit}
          accessibilityLabel="Name"
          className="rounded-[14px] border border-input bg-background px-4 h-12 text-foreground text-[15px]"
        />
        <View className="flex-row gap-3 mt-5">
          <Pressable onPress={onClose} accessibilityRole="button" className="flex-1 h-12 rounded-[14px] bg-muted items-center justify-center active:opacity-80">
            <Text className="text-foreground text-[15px] font-semibold">Cancel</Text>
          </Pressable>
          <Pressable
            onPress={submit}
            disabled={!ready}
            accessibilityRole="button"
            accessibilityState={{ disabled: !ready }}
            className="flex-1 h-12 rounded-[14px] bg-action items-center justify-center active:opacity-85"
            style={{ opacity: ready ? 1 : 0.45 }}
          >
            <Text className="text-action-foreground text-[15px] font-bold">Rename</Text>
          </Pressable>
        </View>
      </View>
    </BottomSheet>
  );
}
