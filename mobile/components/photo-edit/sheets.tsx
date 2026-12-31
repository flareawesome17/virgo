/**
 * Saving the edited photo (board 192), and offline (board 219), where the save
 * waits for a connection and then goes by itself. Save as preset is New
 * preset, in preset-sheets.tsx.
 */
import { useState } from 'react';
import { Text, View } from 'react-native';
import { ClockIcon, CloudOffIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, TextButton } from '@/components/Button';
import { PickRow } from '@/components/PickRow';
import { SheetHeader } from '@/components/SheetHeader';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';
import { sizeText } from '@/src/lib/size-text';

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
  onCancel,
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
  /** Stops a save on its way, which can be fetching a 40 MB original (board 387). */
  onCancel: () => void;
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
      waits: `Needs the original${originalBytes ? `: ${sizeText(originalBytes)}` : ''}, downloads when you’re back`,
    },
  ];
  const grouped = (n: number) => n.toLocaleString('en-US').replace(/,/g, ' ');

  return (
    <BottomSheet visible={visible} onClose={onClose} dismissible={!busy}>
      <SheetHeader title="Save the edited photo" note={offline ? undefined : 'Your edit is already kept in Virgo. This makes the JPEG.'} />
      <View accessibilityRole="radiogroup" className="gap-1" style={{ paddingHorizontal: 13 }}>
        {options.map((option) => (
          <PickRow bare className="px-2" key={option.value} title={option.label} note={option.detail} on={option.value === where} locked={busy} onPress={() => setWhere(option.value)}>
            {offline && (
              <View className="flex-row items-center gap-1.5 pt-1">
                <ClockIcon size={13} color={palette.primary} />
                <Text className="text-primary text-meta font-semibold flex-1">{option.waits}</Text>
              </View>
            )}
          </PickRow>
        ))}
      </View>
      <View style={{ paddingHorizontal: 20, paddingBottom: 12, gap: 8 }}>
        <View className="flex-row items-center justify-between min-h-[44px] border-t border-border/40 mt-2">
          <Text className="text-muted-foreground text-body">Size</Text>
          <Text className="text-foreground text-body font-semibold">
            Full · {grouped(size.width)} × {grouped(size.height)}
          </Text>
        </View>
        {offline && (
          <View className="flex-row items-center gap-2.5 px-3 py-2.5 rounded-[14px] bg-muted">
            <CloudOffIcon size={18} color={palette.primary} />
            <Text className="text-muted-foreground text-meta flex-1">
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
        {problem && <Text className="text-destructive text-meta">{problem}</Text>}
        <Button
          size="lg"
          label={offline ? 'Save when online' : 'Save'}
          busy={progress && `${progress.label}${progress.share !== null ? ` ${Math.round(progress.share * 100)}%` : ''}`}
          onPress={() => onSave(where)}
        />
        {busy && <TextButton tone="quiet" label="Cancel" onPress={onCancel} accessibilityLabel="Cancel saving" />}
      </View>
    </BottomSheet>
  );
}
