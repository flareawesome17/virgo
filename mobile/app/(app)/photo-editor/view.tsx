/**
 * One phone photo from the Photo editor tab (board 224): cull it the way the
 * computer's Library does (pick, reject, stars), swipe for the next, then
 * Edit, Export, Share, send it to an album or hide it from the list.
 */
import { useMemo, useRef, useState } from 'react';
import { FlatList, Share, Text, View, useWindowDimensions, type ViewToken } from 'react-native';
import { Pressable } from '@/components/pressable';
import { goBackOr } from '@/components/ScreenHeader';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import type * as MediaLibrary from 'expo-media-library';
import { ChevronLeftIcon, CheckIcon, DownloadIcon, Share2Icon, SlidersHorizontalIcon, StarIcon, UploadIcon, XIcon, type LucideIcon } from 'lucide-react-native';
import { AlbumPickSheet } from '@/components/chat/files/AlbumPickSheet';
import { ExportSheet } from '@/components/photo-edit/export-sheet';
import { EDITOR } from '@/components/photo-edit/theme';
import type { Album } from '@/src/api';
import { dateAndTime } from '@/src/lib/dates';
import { handToEditor } from '@/src/lib/photo-edit/editor-handoff';
import { exportPhonePhotos, phonePhotoUpload } from '@/src/lib/photo-edit/phone/phone-export';
import { loupeList } from '@/src/lib/photo-edit/phone/phone-loupe';
import { setPhoneMark, usePhoneMarks, type Flag } from '@/src/lib/photo-edit/phone/phone-marks';
import { localUriOf, phoneFile } from '@/src/lib/photo-edit/phone/phone-photos';
import { useUploadActions } from '@/src/providers/UploadProvider';

const GOLD = '#E8C36A';

const leave = () => goBackOr('/(app)/(tabs)/photo-editor');

export default function PhoneLoupe() {
  const { index: start } = useLocalSearchParams<{ index: string }>();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [list] = useState<MediaLibrary.Asset[]>(() => loupeList());
  const [index, setIndex] = useState(() => Math.max(0, Math.min(list.length - 1, Number(start) || 0)));
  const marks = usePhoneMarks();
  const { enqueue } = useUploadActions();
  const [exporting, setExporting] = useState(false);
  const [picking, setPicking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const asset = list[index];
  const mark = asset ? marks[asset.id] : undefined;
  const pageHeight = height - insets.top - 56 - 138 - 82 - insets.bottom;

  const onViewable = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const first = viewableItems[0];
    if (first?.index != null) {
      setIndex(first.index);
      setNote(null);
    }
  }).current;

  const flag = (value: Flag) => {
    if (!asset) return;
    void Haptics.selectionAsync();
    setPhoneMark(asset.id, { flag: mark?.flag === value ? null : value });
  };
  const rate = (stars: number) => {
    if (!asset) return;
    void Haptics.selectionAsync();
    setPhoneMark(asset.id, { stars: mark?.stars === stars ? 0 : stars });
  };

  const edit = () => {
    if (!asset) return;
    const file = phoneFile(asset);
    handToEditor({ file, albumId: '', albumName: null });
    router.push(`/photo-editor/edit?key=${encodeURIComponent(file.key)}`);
  };
  const share = async () => {
    if (!asset) return;
    try {
      const url = await localUriOf(asset.id);
      await Share.share({ url });
    } catch {
      setNote('This photo couldn’t be shared.');
    }
  };
  const sendTo = async (album: Album) => {
    setPicking(false);
    if (!asset) return;
    try {
      enqueue([await phonePhotoUpload({ id: asset.id, filename: asset.filename }, album)]);
      setNote(`Sending to ${album.name}`);
    } catch {
      setNote('This photo couldn’t be read.');
    }
  };
  const hide = () => {
    if (!asset) return;
    // Rejected photos are dimmed in the grid; Hide is the same, and moves on.
    setPhoneMark(asset.id, { flag: 'reject' });
    setNote('Marked as rejected. Undo with Reject.');
  };

  const data = useMemo(() => list, [list]);
  if (!asset) {
    return (
      // With a way back (board 281): it was a dead end with no button at all.
      <View style={{ flex: 1, backgroundColor: EDITOR.background, paddingTop: insets.top }}>
        <Pressable className="active:opacity-60"
          onPress={leave}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={{ width: 44, height: 44, marginLeft: 4, alignItems: 'center', justifyContent: 'center' }}
        >
          <ChevronLeftIcon size={26} color={EDITOR.text} />
        </Pressable>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
          <Text style={{ color: EDITOR.muted, fontSize: 15, lineHeight: 21, textAlign: 'center' }}>This photo isn’t here any more.</Text>
        </View>
      </View>
    );
  }

  const actions: [LucideIcon, string, () => void, boolean?][] = [
    [Share2Icon, 'Share', () => void share()],
    [DownloadIcon, 'Export', () => setExporting(true)],
    [SlidersHorizontalIcon, 'Edit', edit, true],
    [UploadIcon, 'To an album', () => setPicking(true)],
    [XIcon, 'Hide', hide],
  ];

  return (
    <View style={{ flex: 1, backgroundColor: EDITOR.background, paddingTop: insets.top }}>
      <StatusBar style="light" />
      <View style={{ height: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 }}>
        <Pressable className="active:opacity-60" onPress={leave} accessibilityRole="button" accessibilityLabel="Back to the photos" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <ChevronLeftIcon size={26} color={EDITOR.text} />
        </Pressable>
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Text numberOfLines={1} style={{ color: EDITOR.text, fontSize: 15, fontWeight: '600' }}>
            {asset.filename}
          </Text>
          <Text numberOfLines={1} style={{ color: EDITOR.muted, fontSize: 13 }}>
            {dateAndTime(new Date(asset.creationTime))} · {(index + 1).toLocaleString('en-US')} of {list.length.toLocaleString('en-US')}
          </Text>
        </View>
        <View style={{ width: 44 }} />
      </View>

      <FlatList
        data={data}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        initialScrollIndex={index}
        getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
        keyExtractor={(item) => item.id}
        onViewableItemsChanged={onViewable}
        viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
        windowSize={3}
        style={{ flexGrow: 0, height: pageHeight }}
        renderItem={({ item }) => (
          <View style={{ width, height: pageHeight }}>
            <Image accessible accessibilityRole="image" source={{ uri: item.uri }} contentFit="contain" recyclingKey={item.id} style={{ width: '100%', height: '100%', opacity: marks[item.id]?.flag === 'reject' ? 0.45 : 1 }} accessibilityLabel={item.filename} />
          </View>
        )}
      />

      <View style={{ height: 138, alignItems: 'center', gap: 14, paddingTop: 14 }}>
        {note ? <Text style={{ color: EDITOR.soft, fontSize: 13, position: 'absolute', top: -22 }}>{note}</Text> : null}
        <View accessibilityRole="radiogroup" accessibilityLabel="Flag" style={{ flexDirection: 'row', gap: 10 }}>
          {(
            [
              ['pick', 'Picked', 'Pick', CheckIcon],
              ['reject', 'Rejected', 'Reject', XIcon],
            ] as const
          ).map(([value, onLabel, offLabel, Icon]) => {
            const on = mark?.flag === value;
            return (
              <Pressable className="active:opacity-60"
                key={value}
                onPress={() => flag(value)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={{ height: 40, paddingLeft: 12, paddingRight: 16, borderRadius: 999, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: on ? '#FFFFFF' : EDITOR.raised }}
                hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              >
                <Icon size={16} color={on ? EDITOR.panel : EDITOR.text} strokeWidth={on ? 3 : 2.6} />
                <Text style={{ color: on ? EDITOR.panel : EDITOR.text, fontSize: 15, fontWeight: on ? '700' : '600' }}>{on ? onLabel : offLabel}</Text>
              </Pressable>
            );
          })}
        </View>
        <View accessibilityRole="radiogroup" accessibilityLabel="Stars" style={{ flexDirection: 'row', gap: 10 }}>
          {[1, 2, 3, 4, 5].map((n) => {
            const on = n <= (mark?.stars ?? 0);
            return (
              <Pressable className="active:opacity-60"
                key={n}
                onPress={() => rate(n)}
                accessibilityRole="radio"
                accessibilityState={{ checked: mark?.stars === n }}
                accessibilityLabel={`${n} star${n > 1 ? 's' : ''}`}
                hitSlop={{ top: 6, bottom: 6, left: 5, right: 5 }}
                style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}
              >
                <StarIcon size={22} color={on ? GOLD : 'rgba(255,255,255,0.45)'} fill={on ? GOLD : 'none'} />
              </Pressable>
            );
          })}
        </View>
      </View>

      <View accessibilityLabel="Photo" style={{ flexDirection: 'row', paddingHorizontal: 12, paddingBottom: Math.max(insets.bottom, 12), height: 70 + Math.max(insets.bottom, 12) }}>
        {actions.map(([Icon, label, onPress, main]) => (
          <Pressable key={label} onPress={onPress} accessibilityRole="button" style={({ pressed }) => ({ flex: 1, height: 56, alignItems: 'center', justifyContent: 'center', gap: 4, opacity: pressed ? 0.6 : 1 })}>
            <Icon size={22} color={main ? EDITOR.accent : 'rgba(255,255,255,0.7)'} />
            <Text style={{ color: main ? EDITOR.text : EDITOR.soft, fontSize: 11, fontWeight: main ? '700' : '600' }}>{label}</Text>
          </Pressable>
        ))}
      </View>

      <ExportSheet
        visible={exporting}
        count={1}
        onClose={() => setExporting(false)}
        run={(options, onProgress, signal) =>
          exportPhonePhotos([{ id: asset.id, filename: asset.filename }], options, onProgress, signal)
        }
      />
      <AlbumPickSheet visible={picking} busyId={null} onClose={() => setPicking(false)} onPick={(album) => void sendTo(album)} />
    </View>
  );
}
