import { View } from 'react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { PickRow } from '@/components/PickRow';
import { SheetHeader } from '@/components/SheetHeader';
import { MEDIA_AUTO_LOAD_LABEL, type MediaAutoLoad } from '@/src/api';
import { useMediaAutoLoad } from '@/src/hooks/useConnectionQuality';

const CHOICES: readonly MediaAutoLoad[] = ['fast', 'always', 'tap'];

/**
 * When photos, films, voice notes and link pictures load by themselves: on
 * Wi-Fi and fast data, always, or only when tapped. Kept on this phone.
 */
export function MediaAutoLoadSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { setting, setSetting } = useMediaAutoLoad();
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <SheetHeader
        title="Load photos, films and voice notes automatically"
        note="Anything that does not load by itself waits for a tap, so messages come first on a weak or costly signal. Kept on this phone only."
      />
      <View className="px-5" accessibilityRole="radiogroup">
        {CHOICES.map((choice) => (
          <PickRow
            key={choice}
            bare
            title={MEDIA_AUTO_LOAD_LABEL[choice]}
            on={setting === choice}
            onPress={() => {
              setSetting(choice);
              onClose();
            }}
          />
        ))}
      </View>
      <Button size="lg" tone="quiet" label="Done" onPress={onClose} className="mx-5 mt-3 mb-5" />
    </BottomSheet>
  );
}
