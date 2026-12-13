/** Saving the edited photo (board 192). Save as preset is New preset, in preset-sheets.tsx. */
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

export type SaveWhere = 'album' | 'phone';

export interface SaveProgress {
  /** What it is doing, for the button. */
  label: string;
  /** 0–1, or null while it can't tell. */
  share: number | null;
}

export function SavePhotoSheet({
  visible,
  albumName,
  canAddToAlbum,
  size,
  progress,
  problem,
  onClose,
  onSave,
}: {
  visible: boolean;
  albumName: string | null;
  canAddToAlbum: boolean;
  /** The copy's size in pixels. */
  size: { width: number; height: number };
  progress: SaveProgress | null;
  problem: string | null;
  onClose: () => void;
  onSave: (where: SaveWhere) => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [where, setWhere] = useState<SaveWhere>(canAddToAlbum ? 'album' : 'phone');
  const busy = progress !== null;
  const options: { value: SaveWhere; label: string; detail: string }[] = [
    ...(canAddToAlbum
      ? [{ value: 'album' as const, label: `Add to ${albumName ?? 'the album'} as a new photo`, detail: 'Next to the original. Counts toward your storage.' }]
      : []),
    { value: 'phone', label: 'Save to this phone', detail: 'Into Photos. Nothing changes in Virgo.' },
  ];
  const grouped = (n: number) => n.toLocaleString('en-US').replace(/,/g, ' ');

  return (
    <BottomSheet visible={visible} onClose={onClose} dismissible={!busy}>
      <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 8 }}>
        <Text accessibilityRole="header" className="text-foreground text-[19px] font-bold px-1 pt-1">
          Save the edited photo
        </Text>
        <Text className="text-muted-foreground text-[13px] leading-[18px] px-1 pb-1">Your edit is already kept in Virgo. This makes the JPEG.</Text>
        {options.map((option) => {
          const on = option.value === where;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled: busy }}
              disabled={busy}
              onPress={() => setWhere(option.value)}
              className={`flex-row items-start gap-3 px-3.5 py-3 rounded-[14px] border ${on ? 'bg-muted border-input' : 'border-border'}`}
            >
              <View className={`w-5 h-5 mt-0.5 rounded-full items-center justify-center border-2 ${on ? 'border-primary' : 'border-input'}`}>
                {on && <View className="w-2.5 h-2.5 rounded-full bg-primary" />}
              </View>
              <View className="flex-1">
                <Text className="text-foreground text-[15px] font-semibold leading-5">{option.label}</Text>
                <Text className="text-muted-foreground text-[13px] leading-[18px] mt-0.5">{option.detail}</Text>
              </View>
            </Pressable>
          );
        })}
        <View className="flex-row items-center justify-between min-h-[44px] px-1 border-t border-border mt-1">
          <Text className="text-muted-foreground text-[15px]">Size</Text>
          <Text className="text-foreground text-[15px] font-semibold">
            Full · {grouped(size.width)} × {grouped(size.height)}
          </Text>
        </View>
        {problem && <Text className="text-destructive text-[13px] leading-[18px] px-1">{problem}</Text>}
        <Pressable
          onPress={() => onSave(where)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityState={{ busy }}
          className="h-[50px] rounded-full bg-action items-center justify-center flex-row gap-2 active:opacity-85"
        >
          {busy && <ActivityIndicator color={palette.actionForeground} />}
          <Text className="text-action-foreground text-base font-bold">
            {progress ? `${progress.label}${progress.share !== null ? ` ${Math.round(progress.share * 100)}%` : ''}` : 'Save'}
          </Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}
