import { Text, View } from 'react-native';
import { ArrowLeftIcon, ArrowRightIcon, StarIcon, Trash2Icon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/ListRow';
import { RemoteImage } from '@/components/RemoteImage';
import { SheetHeader } from '@/components/SheetHeader';
import { VideoThumbnail } from '@/components/VideoThumbnail';
import { pieceLine, type PieceAbout, type PieceKind } from './parts';

/**
 * Arranging one chosen piece: cover, earlier, later, out. A sheet, not an
 * alert: Android shows an alert's first three buttons and drops the rest.
 *
 * Moving earlier or later keeps the sheet open on the piece as it moves, so
 * it can be walked along the row; making it the cover or taking it out is the
 * end of the errand, and closes it.
 */
export function ArrangeSheet({
  index,
  count,
  still,
  kind,
  about,
  onCover,
  onEarlier,
  onLater,
  onRemove,
  onClose,
}: {
  /** Which chosen piece, from 0; null while the sheet is shut. */
  index: number | null;
  count: number;
  still?: string;
  kind?: PieceKind;
  about?: PieceAbout;
  onCover: () => void;
  onEarlier: () => void;
  onLater: () => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const line = pieceLine(about);
  return (
    <BottomSheet visible={index !== null} onClose={onClose}>
      <SheetHeader title={index === 0 ? 'The cover' : `Number ${(index ?? 0) + 1}`} />

      <View className="px-5 pb-1.5 flex-row items-center gap-3">
        <View className="bg-muted" style={{ width: 72, height: 72, borderRadius: 14, overflow: 'hidden' }}>
          {still ? (
            <RemoteImage source={{ uri: still }} style={{ flex: 1 }} />
          ) : kind === 'video' ? (
            <View className="flex-1 items-center justify-center bg-secondary">
              <VideoThumbnail size={42} />
            </View>
          ) : null}
        </View>
        {line ? (
          <Text numberOfLines={3} className="flex-1 text-muted-foreground text-meta">
            {line}
          </Text>
        ) : null}
      </View>

      {index !== null && index > 0 && (
        <ListRow
          sheet
          icon={StarIcon}
          title="Make it the cover"
          note="It goes first, and is what the feed shows."
          onPress={onCover}
        />
      )}
      {index !== null && index > 0 && (
        <ListRow sheet icon={ArrowLeftIcon} title="Move earlier" onPress={onEarlier} />
      )}
      {index !== null && index < count - 1 && (
        <ListRow sheet icon={ArrowRightIcon} title="Move later" onPress={onLater} />
      )}
      <ListRow sheet danger icon={Trash2Icon} title="Take it out" onPress={onRemove} />

      <Button tone="quiet" label="Done" onPress={onClose} className="mx-5 mt-2 mb-3" />
    </BottomSheet>
  );
}
