/**
 * Saving the edited photo (board 192), and offline (board 219), where the save
 * waits for a connection and then goes by itself. Save as preset is New
 * preset, in preset-sheets.tsx.
 */
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { ClockIcon, CloudOffIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { formatBytes } from '@/src/api';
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
  offline = false,
  waitingEdits = 0,
  originalBytes = null,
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
  /** No connection: the save waits for one. */
  offline?: boolean;
  /** Photos whose edits are kept on this phone, still to send. */
  waitingEdits?: number;
  /** The original's size, which saving has to fetch. */
  originalBytes?: number | null;
  onClose: () => void;
  onSave: (where: SaveWhere) => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [where, setWhere] = useState<SaveWhere>(canAddToAlbum ? 'album' : 'phone');
  const busy = progress !== null;
  const options: { value: SaveWhere; label: string; detail: string; waits: string }[] = [
    ...(canAddToAlbum
      ? [
          {
            value: 'album' as const,
            label: `Add to ${albumName ?? 'the album'} as a new photo`,
            detail: 'Next to the original. Counts toward your storage.',
            waits: 'Waits for a connection, then goes by itself',
          },
        ]
      : []),
    {
      value: 'phone',
      label: 'Save to this phone',
      detail: offline ? 'Into Photos, full size.' : 'Into Photos. Nothing changes in Virgo.',
      waits: `Needs the original${originalBytes ? `: ${formatBytes(originalBytes)}` : ''}, downloads when you’re back`,
    },
  ];
  const grouped = (n: number) => n.toLocaleString('en-US').replace(/,/g, ' ');

  return (
    <BottomSheet visible={visible} onClose={onClose} dismissible={!busy}>
      <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 8 }}>
        <Text accessibilityRole="header" className="text-foreground text-[19px] font-bold px-1 pt-1">
          Save the edited photo
        </Text>
        {!offline && (
          <Text className="text-muted-foreground text-[13px] leading-[18px] px-1 pb-1">Your edit is already kept in Virgo. This makes the JPEG.</Text>
        )}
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
                {offline && (
                  <View className="flex-row items-center gap-1.5 pt-1">
                    <ClockIcon size={13} color={palette.primary} />
                    <Text className="text-primary text-[12px] font-semibold flex-1">{option.waits}</Text>
                  </View>
                )}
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
        {offline && (
          <View className="flex-row items-center gap-2.5 px-3 py-2.5 rounded-xl bg-muted">
            <CloudOffIcon size={18} color={palette.primary} />
            <Text className="text-muted-foreground text-[13px] leading-[18px] flex-1">
              Your edits themselves are already kept on this phone.
              {waitingEdits > 0 && (
                <Text className="text-foreground font-semibold">
                  {' '}
                  {waitingEdits === 1 ? '1 photo' : `${waitingEdits} photos`} waiting to send.
                </Text>
              )}
            </Text>
          </View>
        )}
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
            {progress ? `${progress.label}${progress.share !== null ? ` ${Math.round(progress.share * 100)}%` : ''}` : offline ? 'Save when online' : 'Save'}
          </Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}
