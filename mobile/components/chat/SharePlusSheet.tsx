import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { CameraIcon, type LucideIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { BottomSheet } from '@/components/BottomSheet';
import { SectionHeading } from '@/components/SectionHeading';
import { SheetHeader } from '@/components/SheetHeader';
import { NATIVE_FEATURES } from '@/src/lib/native-features';
import { CARD_ICON, SAVED_REPLIES_ICON } from './cards/card-icons';

cssInterop(CameraIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/** What the + sheet offers. */
export type ShareChoice =
  | 'album-photos'
  | 'date-plan'
  | 'booking'
  | 'job-post'
  | 'post'
  | 'package'
  | 'pay-card'
  | 'saved-replies'
  // From your phone: these use your storage.
  | 'photos'
  | 'file'
  // Only on a build that has the camera (NATIVE_FEATURES.camera).
  | 'camera';

const TILES: { key: ShareChoice; label: string; icon: LucideIcon; hint: string }[] = [
  { key: 'album-photos', label: 'Album photos', icon: CARD_ICON['album-photos'], hint: 'Choose photos from an album to send as a link' },
  { key: 'date-plan', label: 'Plan a date', icon: CARD_ICON['date-plan'], hint: 'Puts a date on your Schedule and invites the chat' },
  { key: 'booking', label: 'Booking', icon: CARD_ICON.booking, hint: 'Shares one of your bookings' },
  { key: 'job-post', label: 'Job post', icon: CARD_ICON['job-post'], hint: 'Shares one of your job posts' },
  { key: 'post', label: 'A post', icon: CARD_ICON.post, hint: 'Shares one of your posts' },
  { key: 'package', label: 'Package', icon: CARD_ICON.package, hint: "Shares a package's statement" },
  { key: 'pay-card', label: 'How to pay', icon: CARD_ICON['pay-card'], hint: 'Sends one of your ways to pay' },
  { key: 'saved-replies', label: 'Saved replies', icon: SAVED_REPLIES_ICON, hint: 'Puts one of your saved replies in the message' },
];

const FROM_PHONE: { key: ShareChoice; label: string; icon: LucideIcon; hint: string }[] = [
  { key: 'photos', label: 'Photos', icon: CARD_ICON.photos, hint: 'Choose up to 10 photos from your phone. They use your storage' },
  { key: 'file', label: 'A file', icon: CARD_ICON.file, hint: 'Choose a PDF from your phone. It uses your storage' },
];

const CAMERA = { key: 'camera', label: 'Camera', icon: CameraIcon, hint: 'Take a photo to send. It uses your storage' } as const;

const COLUMNS = 4;
const SIDE = 12;
const GAP = 8;
/** The phone's own three, a row of larger tiles above the rest (board 321). */
const BIG_COLUMNS = 3;

type Tile = (typeof TILES)[number] | typeof CAMERA;

/**
 * The composer's +: your phone's photos, camera and files first, larger,
 * since they are what a chat sends most (board 321); then what can be shared
 * from the rest of Virgo, which uses none of your storage (album photos go as
 * a link to the files already there).
 *
 * Offline, the Virgo cards dim and say they need a connection (board 319):
 * photos and files wait in the outbox and send later, cards can't, and they
 * used to fail only after one had been picked.
 *
 * Picking one closes the sheet; the screen opens what comes next from
 * `onClosed`, since iOS will not present a sheet or a screen over one that
 * is still leaving.
 */
export function SharePlusSheet({
  visible,
  onClose,
  onClosed,
  onPick,
  offline = false,
}: {
  visible: boolean;
  onClose: () => void;
  onClosed?: () => void;
  onPick: (choice: ShareChoice) => void;
  /** No connection: the Virgo cards can't be sent until there is one. */
  offline?: boolean;
}) {
  const { width } = useWindowDimensions();
  const row = Math.min(width, 520) - SIDE * 2;
  const tile = Math.floor((row - GAP * (COLUMNS - 1)) / COLUMNS);
  const bigTile = Math.floor((row - GAP * (BIG_COLUMNS - 1)) / BIG_COLUMNS);

  const tileFor = ({ key, label, icon: Icon, hint }: Tile) => {
    const accent = key === 'album-photos';
    return (
      <Pressable
        key={key}
        onPress={() => onPick(key)}
        disabled={offline}
        accessibilityRole="button"
        accessibilityLabel={offline ? `${label}, needs a connection` : label}
        accessibilityHint={offline ? undefined : hint}
        accessibilityState={{ disabled: offline }}
        className={`items-center rounded-2xl pt-2.5 pb-2 gap-2 active:opacity-60 ${offline ? 'opacity-50' : ''}`}
        style={{ width: tile }}
      >
        <View
          className={`w-12 h-12 rounded-[14px] items-center justify-center ${accent ? 'bg-primary/10' : 'bg-muted'}`}
        >
          <Icon size={22} className={accent ? 'text-primary' : 'text-foreground'} />
        </View>
        <Text
          className="text-foreground text-meta font-semibold text-center"
          numberOfLines={2}
          // Room for two lines on every tile, so the icons stay level.
          style={{ minHeight: 36 }}
        >
          {label}
        </Text>
      </Pressable>
    );
  };

  const bigFor = ({ key, label, icon: Icon, hint }: Tile) => (
    <Pressable
      key={key}
      onPress={() => onPick(key)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      className="items-center rounded-2xl pt-2 pb-1.5 gap-2 active:opacity-60"
      style={{ width: bigTile }}
    >
      <View className="w-16 h-16 rounded-[20px] items-center justify-center bg-action">
        <Icon size={26} className="text-action-foreground" />
      </View>
      <Text className="text-foreground text-meta font-semibold text-center" numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );

  const [photos, file] = FROM_PHONE;

  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <SheetHeader title="Share in this chat" />
      <View className="flex-row pb-1" style={{ paddingHorizontal: SIDE, columnGap: GAP }}>
        {bigFor(photos)}
        {/* The camera needs a store build: the installed apps say it's coming. */}
        {NATIVE_FEATURES.camera ? (
          bigFor(CAMERA)
        ) : (
          <View
            accessible
            accessibilityRole="button"
            accessibilityLabel="Camera, coming in the next app update"
            accessibilityState={{ disabled: true }}
            className="items-center rounded-2xl pt-2 pb-1.5 gap-2"
            style={{ width: bigTile }}
          >
            <View className="w-16 h-16 rounded-[20px] items-center justify-center bg-muted opacity-50">
              <CameraIcon size={26} className="text-foreground" />
            </View>
            <View>
              <Text className="text-muted-foreground text-meta font-semibold text-center" numberOfLines={1}>
                Camera
              </Text>
              <Text className="text-muted-foreground text-meta text-center" numberOfLines={2}>
                Next app update
              </Text>
            </View>
          </View>
        )}
        {bigFor(file)}
      </View>
      <Text className="text-muted-foreground text-meta px-5 pb-1 text-center">
        {offline ? 'These wait and send when you’re back online.' : 'These use your storage.'}
      </Text>
      <SectionHeading
        quiet
        className="px-5 pt-3 pb-2"
        right={offline ? <Text className="text-warning text-meta font-semibold">Needs a connection</Text> : undefined}
      >
        {offline ? 'From Virgo' : 'From Virgo · uses none of your storage'}
      </SectionHeading>
      <View className="flex-row flex-wrap pb-2" style={{ paddingHorizontal: SIDE, columnGap: GAP, rowGap: 4 }}>
        {TILES.map(tileFor)}
      </View>
    </BottomSheet>
  );
}
