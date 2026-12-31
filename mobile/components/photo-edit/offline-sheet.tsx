/**
 * Album ⋯ → Edit offline (board 220): keeps an editing copy of every photo on
 * the phone so the editor opens with no signal, and, once kept, how far it has
 * got and the way to free the space.
 */
import { useState } from 'react';
import { Text, View } from 'react-native';
import { AppSwitch } from '@/components/AppSwitch';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, TextButton } from '@/components/Button';
import { SheetHeader } from '@/components/SheetHeader';
import { BYTES_PER_PHOTO_ESTIMATE, type KeptStatus } from '@/src/lib/photo-edit/offline/kept-albums';
import { sizeText } from '@/src/lib/size-text';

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
      return `${done} of ${total} on this phone`;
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
  onRetry,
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
  /** Fetches the copies that failed, now. */
  onRetry: () => void;
  onRelease: () => void;
  onClose: () => void;
}) {
  const [wifiOnly, setWifiOnly] = useState(true);
  const kept = status !== null;
  const wifi = kept ? status.album.wifiOnly : wifiOnly;
  const left = kept && status.state === 'failed' ? status.total - status.done : 0;
  const share = kept && status.total ? status.done / status.total : 0;

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <SheetHeader
        title={kept ? 'Kept for offline editing' : 'Edit this album offline'}
        note={
          kept
            ? `${albumName} opens in the editor with no signal. Edits made offline go to Virgo when you’re back.`
            : 'Keeps a sharp editing copy of every photo on this phone, so the editor opens with no signal: on location, on a plane.'
        }
      />
      <View style={{ paddingHorizontal: 20, paddingBottom: 12, gap: 10 }}>
        <View className="px-3 py-2.5 rounded-[14px] bg-muted" style={{ gap: 2 }}>
          {kept ? (
            <>
              <Text accessibilityRole="text" accessibilityLiveRegion="polite" className="text-foreground text-body font-semibold">
                {statusLine(status)}
              </Text>
              <Text className="text-muted-foreground text-meta">
                {left > 0
                  ? `${left.toLocaleString('en-US')} couldn’t be fetched · ${sizeText(status.bytes)} on this phone`
                  : `${sizeText(status.bytes)} on this phone · editing copies, 2048 px`}
              </Text>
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
              <Text className="text-foreground text-body font-semibold">
                {photos(photoCount)} · about {sizeText(photoCount * BYTES_PER_PHOTO_ESTIMATE)} on this phone
              </Text>
              <Text className="text-muted-foreground text-meta">Editing copies, 2048 px. Not the originals: those download only to save full size.</Text>
            </>
          )}
        </View>

        {status?.state === 'failed' ? (
          <Button size="lg" label={left > 0 ? `Try the other ${left.toLocaleString('en-US')} again` : 'Try again'} onPress={onRetry} />
        ) : null}

        <View className="flex-row items-center gap-3 min-h-[52px]">
          <Text className="flex-1 text-foreground text-body font-semibold">Only on Wi‑Fi</Text>
          <AppSwitch
            value={wifi}
            onValueChange={(next) => (kept ? onWifiOnly(next) : setWifiOnly(next))}
            accessibilityLabel="Only on Wi‑Fi"
          />
        </View>

        {kept ? (
          <>
            <TextButton tone="danger" icon={null} label="Stop keeping offline" onPress={onRelease} />
            <Text className="text-muted-foreground text-meta text-center">
              Frees {sizeText(status.bytes)}. Edits stay in Virgo, and any still waiting on this phone still go.
            </Text>
          </>
        ) : (
          <>
            <Button size="lg" label="Keep for offline editing" disabled={photoCount === 0} onPress={() => onKeep(wifiOnly)} />
            <Text className="text-muted-foreground text-meta text-center">Album ⋯ → Edit offline. Undo it there to free the space.</Text>
          </>
        )}
      </View>
    </BottomSheet>
  );
}
