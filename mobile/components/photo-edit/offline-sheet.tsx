/**
 * Album ⋯ → Edit offline (board 220): keeps an editing copy of every photo on
 * the phone so the editor opens with no signal, and, once kept, how far it has
 * got and the way to free the space.
 */
import { useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { formatBytes } from '@/src/api';
import { useTheme } from '@/src/hooks';
import { BYTES_PER_PHOTO_ESTIMATE, type KeptStatus } from '@/src/lib/photo-edit/offline/kept-albums';
import { PALETTES } from '@/theme';

const photos = (n: number) => (n === 1 ? '1 photo' : `${n.toLocaleString('en-US')} photos`);

function statusLine(status: KeptStatus): string {
  const { state, done, total } = status;
  switch (state) {
    case 'getting':
      return total ? `Getting copies: ${done} of ${total}` : 'Listing the album…';
    case 'waiting-wifi':
      return `Waiting for Wi‑Fi: ${done} of ${total} on this phone`;
    case 'waiting-connection':
      return `Waiting for a connection: ${done} of ${total} on this phone`;
    case 'failed':
      return `${done} of ${total} on this phone. Some couldn’t be fetched; it tries again next time.`;
    default:
      return total ? `All ${photos(total)} ready to edit offline` : 'No photos this phone can edit yet';
  }
}

export function KeepOfflineSheet({
  visible,
  albumName,
  photoCount,
  status,
  onKeep,
  onWifiOnly,
  onRelease,
  onClose,
}: {
  visible: boolean;
  albumName: string;
  /** Photos in the album, for the estimate before keeping. */
  photoCount: number;
  /** Null until it is kept. */
  status: KeptStatus | null;
  onKeep: (wifiOnly: boolean) => void;
  onWifiOnly: (wifiOnly: boolean) => void;
  onRelease: () => void;
  onClose: () => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [wifiOnly, setWifiOnly] = useState(true);
  const kept = status !== null;
  const wifi = kept ? status.album.wifiOnly : wifiOnly;
  const share = kept && status.total ? status.done / status.total : 0;

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 10 }}>
        <View className="px-1 pt-1">
          <Text accessibilityRole="header" className="text-foreground text-[19px] font-bold">
            {kept ? 'Kept for offline editing' : 'Edit this album offline'}
          </Text>
          <Text className="text-muted-foreground text-[13px] leading-[18px] mt-1">
            {kept
              ? `${albumName} opens in the editor with no signal. Edits made offline go to Virgo when you’re back.`
              : 'Keeps a sharp editing copy of every photo on this phone, so the editor opens with no signal: on location, on a plane.'}
          </Text>
        </View>

        <View className="px-3 py-2.5 rounded-[14px] bg-muted" style={{ gap: 2 }}>
          {kept ? (
            <>
              <Text accessibilityRole="text" accessibilityLiveRegion="polite" className="text-foreground text-[15px] font-bold">
                {statusLine(status)}
              </Text>
              <Text className="text-muted-foreground text-[13px] leading-[18px]">{formatBytes(status.bytes)} on this phone · editing copies, 2048 px</Text>
              {status.state !== 'ready' && status.total > 0 && (
                <View
                  accessibilityRole="progressbar"
                  accessibilityValue={{ min: 0, max: status.total, now: status.done }}
                  className="h-1 rounded-full bg-border mt-2 overflow-hidden"
                >
                  <View className="h-1 rounded-full bg-primary" style={{ width: `${Math.round(share * 100)}%` }} />
                </View>
              )}
            </>
          ) : (
            <>
              <Text className="text-foreground text-[15px] font-bold">
                {photos(photoCount)} · about {formatBytes(photoCount * BYTES_PER_PHOTO_ESTIMATE)} on this phone
              </Text>
              <Text className="text-muted-foreground text-[13px] leading-[18px]">Editing copies, 2048 px. Not the originals: those download only to save full size.</Text>
            </>
          )}
        </View>

        <View className="flex-row items-center gap-3 px-1 min-h-[44px]">
          <Text className="flex-1 text-foreground text-[15px]">Only on Wi‑Fi</Text>
          <Switch
            value={wifi}
            onValueChange={(next) => (kept ? onWifiOnly(next) : setWifiOnly(next))}
            accessibilityLabel="Only on Wi‑Fi"
            trackColor={{ true: palette.action }}
          />
        </View>

        {kept ? (
          <>
            <Pressable
              onPress={onRelease}
              accessibilityRole="button"
              className="h-[50px] rounded-full border border-border items-center justify-center active:opacity-85"
            >
              <Text className="text-destructive text-base font-bold">Stop keeping offline</Text>
            </Pressable>
            <Text className="text-muted-foreground text-[12px] leading-4 text-center">
              Frees {formatBytes(status.bytes)}. Edits stay in Virgo, and any still waiting on this phone still go.
            </Text>
          </>
        ) : (
          <>
            <Pressable
              onPress={() => onKeep(wifiOnly)}
              disabled={photoCount === 0}
              accessibilityRole="button"
              accessibilityState={{ disabled: photoCount === 0 }}
              className="h-[50px] rounded-full bg-action items-center justify-center active:opacity-85"
              style={{ opacity: photoCount === 0 ? 0.4 : 1 }}
            >
              <Text className="text-action-foreground text-base font-bold">Keep for offline editing</Text>
            </Pressable>
            <Text className="text-muted-foreground text-[12px] leading-4 text-center">Album ⋯ → Edit offline. Undo it there to free the space.</Text>
          </>
        )}
      </View>
    </BottomSheet>
  );
}
