import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { ChevronLeftIcon } from 'lucide-react-native';
import { InsetFrame } from '@/components/InsetFrame';
import { Pressable } from '@/components/pressable';
import { RemoteImage } from '@/components/RemoteImage';
import { YearBar, useYearInsets } from '@/components/year/YearBar';
import { YEAR_PICKS, type YearPhoto } from '@/src/api';
import { useTheme } from '@/src/hooks';
import { toast } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

const MARGIN = 12;
const GAP = 6;
/** The ring around a chosen one sits in the gap, so nothing shifts as it comes and goes. */
const RING = 3;

/**
 * Which photographs go on the picture, one to five, in the order they are
 * tapped. Back leaves them as they were; Done keeps the change.
 */
export function YearPhotos({
  choices,
  picked,
  onBack,
  onDone,
}: {
  choices: YearPhoto[];
  /** File keys, in order. */
  picked: string[];
  onBack: () => void;
  onDone: (picked: string[]) => void;
}) {
  const { width } = useWindowDimensions();
  const insets = useYearInsets();
  const [chosen, setChosen] = useState(picked);
  const tile = Math.floor((width - MARGIN * 2 - GAP * 2) / 3);

  const toggle = (fileKey: string) => {
    if (chosen.includes(fileKey)) setChosen(chosen.filter((key) => key !== fileKey));
    else if (chosen.length < YEAR_PICKS) setChosen([...chosen, fileKey]);
    else toast({ text: 'Five is the most it holds. Tap one to take it off first.', icon: 'none', bottom: 96 });
  };

  return (
    <InsetFrame>
      <YearBar
        icon={ChevronLeftIcon}
        label="Back"
        title="Change photos"
        onLeave={onBack}
        done={{ onPress: () => onDone(chosen), disabled: chosen.length === 0 }}
      />
      <ScrollView contentContainerStyle={{ paddingBottom: 16 }}>
        <Text className="text-secondary-foreground text-control px-5 pt-2 pb-4">
          {chosen.length === 0
            ? 'Choose at least one.'
            : choices.length > YEAR_PICKS
              ? 'We picked five. Tap to swap any of them.'
              : 'Tap a photo to leave it out.'}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP, paddingHorizontal: MARGIN }}>
          {choices.map((photo, i) => (
            <Tile
              key={photo.fileKey}
              photo={photo}
              width={tile}
              place={chosen.indexOf(photo.fileKey) + 1}
              label={`Photo ${i + 1} of ${choices.length}`}
              onPress={() => toggle(photo.fileKey)}
            />
          ))}
        </View>
      </ScrollView>
      <View className="px-4 pt-3" style={{ paddingBottom: Math.max(insets.bottom, 12) + 4 }}>
        <View className="rounded-lg bg-action-soft px-4 py-3.5">
          <Text className="text-action-soft-foreground text-body font-medium">
            Clients in the photo? Share only what they’ve said yes to.
          </Text>
        </View>
      </View>
    </InsetFrame>
  );
}

function Tile({
  photo,
  width,
  place,
  label,
  onPress,
}: {
  photo: YearPhoto;
  width: number;
  /** Its number on the picture; 0 when it is not on it. */
  place: number;
  label: string;
  onPress: () => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const height = Math.round(width * 1.17);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityLabel={place ? `${label}, number ${place}` : label}
      accessibilityState={{ checked: place > 0 }}
      style={({ pressed }) => [{ width, height }, pressed && { opacity: 0.6 }]}
    >
      <RemoteImage
        source={{ uri: photo.thumbUrl }}
        placeholder={photo.blurDataUrl ? { uri: photo.blurDataUrl } : undefined}
        placeholderContentFit="cover"
        contentFit="cover"
        style={{ width, height, borderRadius: 10, backgroundColor: palette.muted }}
      />
      {place ? <View pointerEvents="none" style={[styles.ring, { borderColor: palette.action }]} /> : null}
      <View
        style={[
          styles.mark,
          place ? { backgroundColor: palette.action } : { backgroundColor: 'rgba(30, 27, 24, 0.35)', borderWidth: 2, borderColor: 'white' },
        ]}
      >
        {place ? (
          <Text allowFontScaling={false} style={{ color: palette.actionForeground, fontSize: 14, fontWeight: '700' }}>
            {place}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  ring: {
    position: 'absolute',
    left: -RING,
    top: -RING,
    right: -RING,
    bottom: -RING,
    borderWidth: RING,
    borderRadius: 10 + RING,
  },
  mark: {
    position: 'absolute',
    right: 7,
    top: 7,
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
