import { useRef } from 'react';
import { View } from 'react-native';
import { ImageIcon, MusicIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { ListRow } from '@/components/ListRow';
import { SheetHeader } from '@/components/SheetHeader';
import { useUsage } from '@/src/hooks';
import type { UploadSource } from '@/components/upload/useUploadPicker';
import { sizeText } from '@/src/lib/size-text';

/**
 * What to add: two lines, and then the phone's own picker.
 *
 * The choice waits for the sheet to be gone before it is acted on. iOS
 * presents the picker from where this sheet is leaving, and refuses to while
 * it is still on its way down.
 */
export function UploadSourceSheet({
  visible,
  albumName,
  only,
  onChoose,
  onClose,
}: {
  visible: boolean;
  albumName: string | undefined;
  /** Offer one kind alone: an album's audio list only ever adds audio. */
  only?: UploadSource;
  /** After the sheet has closed. */
  onChoose: (source: UploadSource) => void;
  onClose: () => void;
}) {
  const { storageLimitBytes, storageUsedBytes } = useUsage();
  const chosen = useRef<UploadSource | null>(null);
  const choose = (source: UploadSource) => {
    chosen.current = source;
    onClose();
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      onClosed={() => {
        const source = chosen.current;
        chosen.current = null;
        if (source) onChoose(source);
      }}
    >
      <View className="pb-3">
        <SheetHeader
          title={albumName ? `Add to ${albumName}` : 'Add files'}
          note={
            storageLimitBytes != null
              ? `${sizeText(Math.max(storageLimitBytes - storageUsedBytes, 0))} free`
              : undefined
          }
        />
        {only !== 'audio' && (
          <ListRow
            sheet
            icon={ImageIcon}
            title="Photos and videos"
            note="From this phone’s library"
            onPress={() => choose('media')}
          />
        )}
        {only !== 'media' && (
          <ListRow
            sheet
            icon={MusicIcon}
            title="Audio files"
            note="Vows, speeches, a finished track"
            onPress={() => choose('audio')}
          />
        )}
      </View>
    </BottomSheet>
  );
}
