/**
 * The Photo editor tab (phone editor round 2, boards 221, 223, 226): the
 * phone's own photos, straight away, with no importing and no uploading, like
 * the Photo editor on the computer and Lightroom on a phone. Edits, picks and
 * stars are kept on the phone (phone-marks); the originals in Photos never
 * change. Albums kept for offline (part 2) are a source here too, and so are
 * shoots sent from the computer's Library (From the computer, board 222).
 *
 * Tap a photo for the one-photo view (board 224); hold one to choose several
 * and export them (board 225) or send them to an album.
 */
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Linking, RefreshControl, ScrollView, Text, View } from 'react-native';
import { Pressable } from '@/components/pressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Image } from 'expo-image';
import { useIsFocused } from '@react-navigation/native';
import * as MediaLibrary from 'expo-media-library';
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, CloudIcon, CloudOffIcon, FolderIcon, ImageIcon, MonitorIcon, SlidersHorizontalIcon, StarIcon, WifiIcon, XIcon, type LucideIcon } from 'lucide-react-native';
import { AppTopBar } from '@/components/AppTopBar';
import { useTabTop } from '@/src/providers/ChromeProvider';
import { BottomSheet } from '@/components/BottomSheet';
import { useTabBottomInset } from '@/components';
import { AlbumPickSheet } from '@/components/chat/files/AlbumPickSheet';
import { ExportSheet } from '@/components/photo-edit/export-sheet';
import { EDITOR } from '@/components/photo-edit/theme';
import { formatBytes, type Album, type StoredFile } from '@/src/api';
import { useOffline, useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';
import { handToEditor } from '@/src/lib/photo-edit/editor-handoff';
import { keptThumb, useKeptAlbums } from '@/src/lib/photo-edit/offline/kept-albums';
import {
  computerShootsListed, getShootNow, handToShootLoupe, markedItem, setCopiesOnMobileData, shootThumb, syncComputerShoots, useComputerShoots, useCopyRules,
  type ShootStatus,
} from '@/src/lib/photo-edit/offline/computer-shoots';
import { useEditsOutbox } from '@/src/lib/photo-edit/offline/edits-outbox';
import type { ShootItem } from '@/src/api/endpoints/shoots';
import { exportPhonePhotos, phonePhotoUpload } from '@/src/lib/photo-edit/phone/phone-export';
import { handToLoupe } from '@/src/lib/photo-edit/phone/phone-loupe';
import { isEdited, usePhoneMarks, type PhoneMark } from '@/src/lib/photo-edit/phone/phone-marks';
import { useEditedPhonePhotos, usePhoneAlbums, usePhonePhotos, type PhoneSource } from '@/src/lib/photo-edit/phone/phone-photos';
import { useUploadActions } from '@/src/providers/UploadProvider';

const COLUMNS = 4;
const GAP = 2;

type Filter = 'all' | 'picked' | 'edited' | 'not-edited' | 'stars';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'picked', label: 'Picked' },
  { key: 'edited', label: 'Edited' },
  { key: 'not-edited', label: 'Not edited' },
  { key: 'stars', label: '★ 3+' },
];

const count = (n: number) => n.toLocaleString('en-US');

function passes(filter: Filter, mark: PhoneMark | undefined): boolean {
  switch (filter) {
    case 'picked':
      return mark?.flag === 'pick';
    case 'edited':
      return isEdited(mark);
    case 'not-edited':
      return !isEdited(mark);
    case 'stars':
      return (mark?.stars ?? 0) >= 3;
    default:
      return true;
  }
}

function dayLabel(ms: number): string {
  const date = new Date(ms);
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
}

type Row = { type: 'day'; key: string; label: string } | { type: 'row'; key: string; items: MediaLibrary.Asset[] };

function rowsOf(assets: MediaLibrary.Asset[]): Row[] {
  const rows: Row[] = [];
  let day = '';
  let dayCount = 0;
  let header: Extract<Row, { type: 'day' }> | null = null;
  let row: MediaLibrary.Asset[] = [];
  const flush = () => {
    if (row.length) rows.push({ type: 'row', key: `r-${row[0].id}`, items: row });
    row = [];
  };
  for (const asset of assets) {
    const label = dayLabel(asset.creationTime);
    if (label !== day) {
      flush();
      if (header) header.label = `${day} · ${count(dayCount)}`;
      day = label;
      dayCount = 0;
      header = { type: 'day', key: `d-${asset.id}`, label };
      rows.push(header);
    }
    dayCount++;
    row.push(asset);
    if (row.length === COLUMNS) flush();
  }
  flush();
  if (header) header.label = `${day} · ${count(dayCount)}`;
  return rows;
}

export default function PhotoEditorTab() {
  const [permission, requestPermission] = MediaLibrary.usePermissions({ granularPermissions: ['photo'] });
  const focused = useIsFocused();
  if (!permission) {
    return (
      <Screen>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color="#FFFFFF" />
        </View>
      </Screen>
    );
  }
  if (!permission.granted) {
    return (
      <Screen>
        <Welcome
          canAsk={permission.canAskAgain}
          onAllow={() => void (permission.canAskAgain ? requestPermission() : Linking.openSettings())}
        />
      </Screen>
    );
  }
  return (
    <Screen>
      <Library limited={permission.accessPrivileges === 'limited'} focused={focused} />
    </Screen>
  );
}

const TOP_BAR_COLORS = { foreground: EDITOR.text, background: EDITOR.background };

function Screen({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  return (
    <View style={{ flex: 1, backgroundColor: EDITOR.background, paddingTop: insets.top }}>
      {focused && <StatusBar style="light" />}
      {/* The same bar as every other tab, light on the editor's dark (board
          279). It had none, so +, Messages and the bell went missing on this
          one tab. */}
      <AppTopBar title="Photo editor" colors={TOP_BAR_COLORS} />
      {children}
    </View>
  );
}

/** Board 226: the first time, asking for Photos. */
function Welcome({ canAsk, onAllow }: { canAsk: boolean; onAllow: () => void }) {
  const bottom = useTabBottomInset();
  const points: [string, string][] = [
    ['Nothing uploads', 'Only what you send to an album goes to Virgo.'],
    ['Your originals never change', 'Virgo keeps the edits; Export makes a new copy.'],
    ['Pick some or all', 'Choose photos, or let Virgo see every photo.'],
  ];
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: bottom + 24 }}>
      <View style={{ alignItems: 'center', paddingTop: 40, gap: 14 }}>
        <View style={{ width: 96, height: 96, borderRadius: 28, backgroundColor: EDITOR.raised, alignItems: 'center', justifyContent: 'center' }}>
          <SlidersHorizontalIcon size={40} color={EDITOR.accent} />
        </View>
        <Text style={{ color: EDITOR.text, fontSize: 22, lineHeight: 28, fontWeight: '800', textAlign: 'center', paddingTop: 10 }}>Edit the photos on your phone</Text>
        <Text style={{ color: EDITOR.soft, fontSize: 15, lineHeight: 21, textAlign: 'center' }}>
          Presets, light, colour and masks, like on the computer. Everything stays on this phone and works with no internet.
        </Text>
        <View style={{ alignSelf: 'stretch', gap: 10, paddingTop: 8 }}>
          {points.map(([title, detail]) => (
            <View key={title} style={{ flexDirection: 'row', gap: 10 }}>
              <CheckIcon size={18} color={EDITOR.accent} strokeWidth={2.6} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: EDITOR.text, fontSize: 14, fontWeight: '700' }}>{title}</Text>
                <Text style={{ color: EDITOR.muted, fontSize: 13, lineHeight: 18 }}>{detail}</Text>
              </View>
            </View>
          ))}
        </View>
      </View>
      <Pressable
        onPress={onAllow}
        accessibilityRole="button"
        style={({ pressed }) => ({ marginTop: 32, height: 50, borderRadius: 14, backgroundColor: EDITOR.fill, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.85 : 1 })}
      >
        <Text style={{ color: EDITOR.text, fontSize: 15, fontWeight: '700' }}>{canAsk ? 'Allow access to Photos' : 'Open Settings to allow Photos'}</Text>
      </Pressable>
    </ScrollView>
  );
}

function Library({ limited, focused }: { limited: boolean; focused: boolean }) {
  const bottom = useTabBottomInset();
  // Tapping this tab again goes back to the top (board 281).
  const topRef = useTabTop();
  const { isOffline } = useOffline();
  const marks = usePhoneMarks();
  const kept = useKeptAlbums();
  const shoots = useComputerShoots();
  const rules = useCopyRules();
  const albums = usePhoneAlbums(true);
  const { enqueue } = useUploadActions();
  const [source, setSource] = useState<PhoneSource>({ kind: 'all' });
  const [filter, setFilter] = useState<Filter>('all');
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [exporting, setExporting] = useState(false);
  const [picking, setPicking] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const photos = usePhonePhotos(source, focused || source.kind !== 'all');
  const editedIds = useMemo(
    () =>
      Object.entries(marks)
        .filter(([, mark]) => isEdited(mark))
        .sort(([, a], [, b]) => (b.editedAt ?? '').localeCompare(a.editedAt ?? ''))
        .map(([id]) => id),
    [marks],
  );
  const edited = useEditedPhonePhotos(editedIds, source.kind === 'edited');
  const keptAlbum = source.kind === 'kept' ? kept.find((status) => status.album.albumId === source.albumId) : undefined;
  const shoot = source.kind === 'shoot' ? shoots.find((status) => status.shoot.share.id === source.shareId) : undefined;

  const listed = source.kind === 'edited' ? edited : photos.assets;
  const shown = useMemo(() => listed.filter((asset) => passes(filter, marks[asset.id])), [listed, filter, marks]);
  const rows = useMemo(() => rowsOf(shown), [shown]);
  const total = source.kind === 'edited' ? edited.length : photos.total;

  const title =
    source.kind === 'all' ? 'All photos' : source.kind === 'edited' ? 'Edited here' : source.kind === 'computer' ? 'From the computer' : source.title;

  const open = (asset: MediaLibrary.Asset) => {
    if (selected) {
      const next = new Set(selected);
      if (next.has(asset.id)) next.delete(asset.id);
      else next.add(asset.id);
      setSelected(next.size ? next : null);
      return;
    }
    handToLoupe(shown);
    router.push(`/photo-editor/view?index=${shown.findIndex((item) => item.id === asset.id)}`);
  };
  const chosen = shown.filter((asset) => selected?.has(asset.id));

  const sendTo = async (album: Album) => {
    setPicking(false);
    const list = chosen;
    setSelected(null);
    setNote(`Sending ${list.length === 1 ? '1 photo' : `${list.length} photos`} to ${album.name}…`);
    const uploads = [];
    for (const asset of list) {
      try {
        uploads.push(await phonePhotoUpload({ id: asset.id, filename: asset.filename }, album));
      } catch {
        // Left out; the rest still go.
      }
    }
    if (uploads.length) enqueue(uploads);
    setNote(uploads.length === list.length ? null : `${list.length - uploads.length} couldn’t be read and stayed behind.`);
  };

  return (
    <View style={{ flex: 1 }}>
      {/* The name is in the top bar now; this row is where the photos come
          from, and the way out of choosing. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 16, paddingRight: selected ? 4 : 16, paddingTop: 4, minHeight: 44 }}>
        <Pressable
          onPress={() => setSourcesOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={`Showing ${title}. Choose where the photos come from`}
          style={({ pressed }) => ({ height: 34, paddingLeft: 12, paddingRight: 10, borderRadius: 999, backgroundColor: EDITOR.raised, flexDirection: 'row', alignItems: 'center', gap: 6, opacity: pressed ? 0.8 : 1, maxWidth: 220 })}
        >
          <Text numberOfLines={1} style={{ color: EDITOR.text, fontSize: 14, fontWeight: '700', flexShrink: 1 }}>
            {title}
          </Text>
          <ChevronDownIcon size={16} color={EDITOR.text} />
        </Pressable>
        <Text numberOfLines={1} style={{ flex: 1, color: EDITOR.muted, fontSize: 13 }}>
          {selected
            ? `${selected.size} chosen`
            : source.kind === 'kept'
              ? `${count(keptAlbum?.done ?? 0)} kept on this phone`
              : source.kind === 'computer'
                ? `${shoots.length} shoot${shoots.length === 1 ? '' : 's'}`
                : source.kind === 'shoot'
                  ? `${count(shoot?.total ?? 0)} photos${shoot && shoot.done < shoot.total ? ` · ${count(shoot.done)} on this phone` : ''}`
              : source.kind === 'all'
                ? `${count(total)} on this phone`
                : `${count(total)} photo${total === 1 ? '' : 's'}`}
        </Text>
        {isOffline ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 7, height: 7, borderRadius: 999, backgroundColor: '#8A7F78' }} />
            <Text style={{ color: EDITOR.soft, fontSize: 12, fontWeight: '600' }}>Offline</Text>
          </View>
        ) : rules.onMobileData && (source.kind === 'computer' || source.kind === 'shoot') ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 7, height: 7, borderRadius: 999, backgroundColor: EDITOR.accent }} />
            <Text style={{ color: EDITOR.soft, fontSize: 12, fontWeight: '600' }}>Mobile data</Text>
          </View>
        ) : null}
        {selected && (
          <Pressable className="active:opacity-60"
            onPress={() => setSelected(null)}
            accessibilityRole="button"
            accessibilityLabel="Stop choosing"
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            <XIcon size={22} color={EDITOR.text} />
          </Pressable>
        )}
      </View>
      {source.kind !== 'kept' && source.kind !== 'computer' && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingVertical: 10 }}>
          {FILTERS.map((item) => {
            const on = item.key === filter;
            return (
              <Pressable className="active:opacity-60"
                key={item.key}
                onPress={() => setFilter(item.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={{ height: 32, paddingHorizontal: 14, borderRadius: 999, justifyContent: 'center', backgroundColor: on ? '#FFFFFF' : EDITOR.raised }}
              >
                <Text style={{ color: on ? '#141210' : EDITOR.soft, fontSize: 13, fontWeight: on ? '700' : '600' }}>{item.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
      {limited && source.kind === 'all' && (
        <Pressable className="active:opacity-60" onPress={() => void MediaLibrary.presentPermissionsPickerAsync(['photo']).catch(() => {})} accessibilityRole="button" style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
          <Text style={{ color: EDITOR.accent, fontSize: 13, fontWeight: '600' }}>Virgo sees only the photos you chose. Choose more</Text>
        </Pressable>
      )}
      {note && <Text style={{ color: EDITOR.soft, fontSize: 13, paddingHorizontal: 16, paddingBottom: 8 }}>{note}</Text>}

      {source.kind === 'computer' ? (
        <ComputerShoots
          shoots={shoots}
          bottom={bottom}
          onOpen={(status) => {
            setSource({ kind: 'shoot', shareId: status.shoot.share.id, title: status.shoot.share.name });
            setFilter('all');
          }}
        />
      ) : source.kind === 'shoot' ? (
        <ShootGrid status={shoot ?? null} filter={filter} bottom={bottom} onBack={() => setSource({ kind: 'computer' })} />
      ) : source.kind === 'kept' ? (
        <KeptGrid albumId={source.albumId} albumName={source.title} files={keptAlbum?.album.files ?? []} bottom={bottom} />
      ) : (
        <FlatList
          ref={topRef}
          data={rows}
          keyExtractor={(row) => row.key}
          contentContainerStyle={{ paddingBottom: bottom + (selected ? 64 : 0) }}
          onEndReachedThreshold={1.5}
          onEndReached={source.kind === 'edited' ? undefined : photos.loadMore}
          refreshControl={<RefreshControl refreshing={false} onRefresh={photos.reload} tintColor="#FFFFFF" />}
          ListEmptyComponent={
            photos.loading ? (
              <ActivityIndicator color="#FFFFFF" style={{ marginTop: 48 }} />
            ) : (
              <Text style={{ color: EDITOR.muted, fontSize: 15, textAlign: 'center', marginTop: 48, paddingHorizontal: 32 }}>
                {photos.failed ? 'Couldn’t read the photos on this phone.' : filter === 'all' ? 'No photos here yet.' : 'No photos match this.'}
              </Text>
            )
          }
          renderItem={({ item: row }) =>
            row.type === 'day' ? (
              <Text style={{ color: EDITOR.muted, fontSize: 13, fontWeight: '700', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 }}>{row.label}</Text>
            ) : (
              <View style={{ flexDirection: 'row', gap: GAP, marginBottom: GAP }}>
                {row.items.map((asset) => (
                  <Tile
                    key={asset.id}
                    asset={asset}
                    mark={marks[asset.id]}
                    selected={selected?.has(asset.id) ?? false}
                    selecting={!!selected}
                    onPress={() => open(asset)}
                    onLongPress={() => setSelected(new Set([...(selected ?? []), asset.id]))}
                  />
                ))}
                {Array.from({ length: COLUMNS - row.items.length }, (_, i) => (
                  <View key={`gap-${i}`} style={{ flex: 1 }} />
                ))}
              </View>
            )
          }
        />
      )}

      {selected && (
        <View
          style={{
            position: 'absolute',
            left: 12,
            right: 12,
            bottom: bottom - 4,
            flexDirection: 'row',
            gap: 8,
            padding: 8,
            borderRadius: 18,
            backgroundColor: EDITOR.sheet,
            borderWidth: 1,
            borderColor: EDITOR.line,
          }}
        >
          <BarButton label="Export" onPress={() => setExporting(true)} />
          <BarButton label="To an album" onPress={() => setPicking(true)} />
        </View>
      )}

      <SourcesSheet
        visible={sourcesOpen}
        source={source}
        total={source.kind === 'all' ? photos.total : null}
        editedCount={editedIds.length}
        albums={albums}
        kept={kept.map((status) => ({ albumId: status.album.albumId, title: status.album.name, done: status.done }))}
        shootCount={shoots.length}
        onClose={() => setSourcesOpen(false)}
        onChoose={(next) => {
          setSource(next);
          setFilter('all');
          setSelected(null);
          setSourcesOpen(false);
        }}
      />
      <ExportSheet
        visible={exporting}
        count={chosen.length}
        onClose={() => {
          setExporting(false);
          setSelected(null);
        }}
        run={(options, onProgress, signal) =>
          exportPhonePhotos(chosen.map((asset) => ({ id: asset.id, filename: asset.filename })), options, onProgress, signal)
        }
      />
      <AlbumPickSheet visible={picking} busyId={null} onClose={() => setPicking(false)} onPick={(album) => void sendTo(album)} />
    </View>
  );
}

function BarButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({ flex: 1, height: 44, borderRadius: 12, backgroundColor: EDITOR.raised, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}
    >
      <Text style={{ color: EDITOR.text, fontSize: 15, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}

function Badge({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <View style={{ width: 18, height: 18, borderRadius: 5, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' }}>
      <Icon size={11} color="#FFFFFF" strokeWidth={2.6} />
    </View>
  );
}

function Tile({
  asset,
  mark,
  selected,
  selecting,
  onPress,
  onLongPress,
}: {
  asset: MediaLibrary.Asset;
  mark: PhoneMark | undefined;
  selected: boolean;
  selecting: boolean;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const edited = isEdited(mark);
  const parts = [asset.filename, mark?.flag === 'pick' ? 'picked' : mark?.flag === 'reject' ? 'rejected' : null, mark?.stars ? `${mark.stars} stars` : null, edited ? 'edited' : null, mark?.sentTo ? `sent to ${mark.sentTo}` : null];
  return (
    <Pressable className="active:opacity-60"
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={280}
      accessibilityRole={selecting ? 'checkbox' : 'imagebutton'}
      accessibilityState={selecting ? { checked: selected } : undefined}
      accessibilityLabel={parts.filter(Boolean).join(', ')}
      style={{ flex: 1, aspectRatio: 1, backgroundColor: EDITOR.raised }}
    >
      <Image
        source={{ uri: asset.uri }}
        recyclingKey={asset.id}
        contentFit="cover"
        transition={80}
        style={{ width: '100%', height: '100%', opacity: mark?.flag === 'reject' ? 0.35 : 1 }}
      />
      {mark?.flag === 'pick' && (
        <View style={{ position: 'absolute', left: 4, top: 4, width: 18, height: 18, borderRadius: 999, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}>
          <CheckIcon size={11} color="#141210" strokeWidth={3} />
        </View>
      )}
      <View style={{ position: 'absolute', right: 4, bottom: 4, flexDirection: 'row', gap: 3 }}>
        {mark?.sentTo && <Badge icon={CloudIcon} />}
        {edited && <Badge icon={SlidersHorizontalIcon} />}
      </View>
      {selecting && (
        <View
          style={{
            position: 'absolute',
            right: 4,
            top: 4,
            width: 22,
            height: 22,
            borderRadius: 999,
            borderWidth: 2,
            borderColor: '#FFFFFF',
            backgroundColor: selected ? EDITOR.fill : 'rgba(0,0,0,0.3)',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {selected && <CheckIcon size={13} color="#FFFFFF" strokeWidth={3} />}
        </View>
      )}
    </Pressable>
  );
}

/** An album kept for offline (part 2): its kept copies; a tap opens the editor on the album photo. */
function KeptGrid({ albumId, albumName, files, bottom }: { albumId: string; albumName: string; files: StoredFile[]; bottom: number }) {
  const rows = useMemo(() => {
    const out: StoredFile[][] = [];
    for (let i = 0; i < files.length; i += COLUMNS) out.push(files.slice(i, i + COLUMNS));
    return out;
  }, [files]);
  const edit = useCallback(
    (file: StoredFile) => {
      handToEditor({ file, albumId, albumName });
      router.push(`/albums/${albumId}/edit?key=${encodeURIComponent(file.key)}`);
    },
    [albumId, albumName],
  );
  return (
    <FlatList
      data={rows}
      keyExtractor={(row) => row[0].key}
      contentContainerStyle={{ paddingBottom: bottom, paddingTop: 8 }}
      ListEmptyComponent={<Text style={{ color: EDITOR.muted, fontSize: 15, textAlign: 'center', marginTop: 48 }}>Nothing kept yet. It fills in as copies arrive.</Text>}
      renderItem={({ item: row }) => (
        <View style={{ flexDirection: 'row', gap: GAP, marginBottom: GAP }}>
          {row.map((file) => {
            const thumb = keptThumb(file.key);
            return (
              <Pressable className="active:opacity-60"
                key={file.key}
                onPress={() => edit(file)}
                accessibilityRole="imagebutton"
                accessibilityLabel={`Edit ${file.originalName}`}
                style={{ flex: 1, aspectRatio: 1, backgroundColor: EDITOR.raised }}
              >
                {thumb && <Image source={{ uri: thumb }} contentFit="cover" recyclingKey={file.key} style={{ width: '100%', height: '100%' }} />}
              </Pressable>
            );
          })}
          {Array.from({ length: COLUMNS - row.length }, (_, i) => (
            <View key={`gap-${i}`} style={{ flex: 1 }} />
          ))}
        </View>
      )}
    />
  );
}

/** Board 223: where the photos come from. */
function SourcesSheet({
  visible,
  source,
  total,
  editedCount,
  albums,
  kept,
  shootCount,
  onClose,
  onChoose,
}: {
  visible: boolean;
  source: PhoneSource;
  total: number | null;
  editedCount: number;
  albums: { id: string; title: string; count: number }[];
  kept: { albumId: string; title: string; done: number }[];
  shootCount: number;
  onClose: () => void;
  onChoose: (source: PhoneSource) => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const isOn = (next: PhoneSource) =>
    next.kind === source.kind &&
    (next.kind !== 'album' || (source.kind === 'album' && source.id === next.id)) &&
    (next.kind !== 'kept' || (source.kind === 'kept' && source.albumId === next.albumId)) &&
    (next.kind !== 'computer' || source.kind === 'computer' || source.kind === 'shoot');
  const item = (icon: LucideIcon, label: string, number: string, next: PhoneSource, detail?: string) => {
    const on = isOn(next);
    const Icon = icon;
    return (
      <Pressable
        key={`${next.kind}-${'id' in next ? next.id : 'albumId' in next ? next.albumId : ''}`}
        onPress={() => onChoose(next)}
        accessibilityRole="radio"
        accessibilityState={{ checked: on }}
        className={`flex-row items-center gap-3 px-2 rounded-xl ${on ? 'bg-muted' : ''}`}
        style={{ minHeight: detail ? 54 : 46 }}
      >
        <Icon size={18} color={on ? palette.primary : palette.mutedForeground} />
        <View className="flex-1">
          <Text className={`text-foreground text-[15px] leading-5 ${on ? 'font-bold' : 'font-medium'}`}>{label}</Text>
          {detail && <Text className="text-muted-foreground text-[12px] leading-4">{detail}</Text>}
        </View>
        <Text className="text-muted-foreground text-[13px]">{number}</Text>
        {on && <CheckIcon size={18} color={palette.primary} strokeWidth={2.6} />}
      </Pressable>
    );
  };
  const heading = (text: string) => <Text className="text-muted-foreground text-[12px] font-bold uppercase tracking-wide px-2 pt-3 pb-1">{text}</Text>;
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <ScrollView style={{ maxHeight: 520 }} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 16 }}>
        <Text accessibilityRole="header" className="text-foreground text-[19px] font-bold px-2 pt-1">
          Show photos from
        </Text>
        {heading('On this phone')}
        {item(ImageIcon, 'All photos', total !== null ? count(total) : '', { kind: 'all' })}
        {albums.map((album) => item(album.title === 'Favourites' ? StarIcon : FolderIcon, album.title, count(album.count), { kind: 'album', id: album.id, title: album.title }))}
        {item(SlidersHorizontalIcon, 'Edited here', count(editedCount), { kind: 'edited' })}
        {heading('From Virgo')}
        {kept.map((album) => item(CloudOffIcon, album.title, count(album.done), { kind: 'kept', albumId: album.albumId, title: album.title }, 'Kept for offline editing'))}
        {item(
          MonitorIcon,
          'From the computer',
          shootCount ? `${shootCount} shoot${shootCount === 1 ? '' : 's'}` : '',
          { kind: 'computer' },
          shootCount ? 'Shoots sent from the Photo editor on the computer' : 'On the computer: Photo editor › Edit on my phone',
        )}
      </ScrollView>
    </BottomSheet>
  );
}

function shootPasses(filter: Filter, item: ShootItem, edited: boolean): boolean {
  switch (filter) {
    case 'picked':
      return item.flag === 1;
    case 'edited':
      return edited;
    case 'not-edited':
      return !edited;
    case 'stars':
      return item.rating >= 3;
    default:
      return true;
  }
}

function shootStateText(status: ShootStatus): string {
  if (status.total > 0 && status.done < status.total) {
    if (status.state === 'waiting-connection') return `Waiting for a connection: ${count(status.done)} of ${count(status.total)} here`;
    if (status.state === 'waiting-wifi') return `Waiting for Wi‑Fi · ${count(status.done)} of ${count(status.total)} here`;
    if (status.state === 'failed') return `${count(status.total - status.done)} couldn’t come down. Pull to try again`;
    return `Coming down: ${count(status.done)} of ${count(status.total)}`;
  }
  if (status.state === 'getting') return 'Checking for changes…';
  if (status.state === 'waiting-wifi') return 'Ready offline · new masks wait for Wi‑Fi';
  return status.state === 'waiting-connection' ? 'Ready offline · edits go when you’re online' : 'Ready offline · edits in step';
}

/** Board 222: the shoots chosen on the computer, kept here for editing anywhere. */
function ComputerShoots({ shoots, bottom, onOpen }: { shoots: readonly ShootStatus[]; bottom: number; onOpen: (status: ShootStatus) => void }) {
  const [refreshing, setRefreshing] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const rules = useCopyRules();
  const refresh = useCallback(() => {
    setRefreshing(true);
    void syncComputerShoots({ force: true }).finally(() => setRefreshing(false));
  }, []);
  const steps = [
    'The computer sends small editing copies (about 1 MB each).',
    'You edit here, online or not.',
    'Each side picks up the other’s edits when it can.',
  ];
  return (
    <ScrollView
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: bottom + 16, gap: 10 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor="#FFFFFF" />}
    >
      <Text style={{ color: EDITOR.soft, fontSize: 14, lineHeight: 20 }}>
        Shoots you chose on the computer with <Text style={{ color: EDITOR.text, fontWeight: '700' }}>Edit on my phone</Text>. The RAWs stay on the computer.
      </Text>
      {shoots.length === 0 && (
        <View style={{ padding: 16, borderRadius: 16, backgroundColor: EDITOR.raised, gap: 6 }}>
          <Text style={{ color: EDITOR.text, fontSize: 15, fontWeight: '700' }}>{computerShootsListed() ? 'No shoots yet' : 'Looking for shoots…'}</Text>
          <Text style={{ color: EDITOR.muted, fontSize: 13, lineHeight: 18 }}>
            In the Photo editor on the computer, open a shoot and choose Edit on my phone. It shows up here, signed in to the same account.
          </Text>
        </View>
      )}
      {shoots.map((status) => {
        const { share } = status.shoot;
        const thumbs = status.shoot.items.slice(0, 3).map((item) => shootThumb(item.key) ?? item.thumbnailUrl);
        const going = status.total > 0 && status.done < status.total;
        const left = status.total - status.done;
        return (
          <Pressable
            key={share.id}
            onPress={() => onOpen(status)}
            accessibilityRole="button"
            accessibilityLabel={`${share.name}, ${count(status.total)} photos from ${share.computer ?? 'the computer'}. ${shootStateText(status)}`}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16, backgroundColor: EDITOR.raised, opacity: pressed ? 0.85 : 1 })}
          >
            <View style={{ width: 64, height: 64, borderRadius: 10, overflow: 'hidden', backgroundColor: EDITOR.sheet, flexDirection: 'row', flexWrap: 'wrap' }}>
              {thumbs[0] ? (
                <Image source={{ uri: thumbs[0] }} contentFit="cover" style={{ width: '100%', height: '100%' }} />
              ) : (
                <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                  <MonitorIcon size={22} color={EDITOR.muted} />
                </View>
              )}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text numberOfLines={1} style={{ color: EDITOR.text, fontSize: 16, fontWeight: '700' }}>{share.name}</Text>
              <Text numberOfLines={1} style={{ color: EDITOR.muted, fontSize: 13 }}>
                {count(status.total)} photo{status.total === 1 ? '' : 's'} · from {share.computer ?? 'the computer'}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 2 }}>
                {going && status.state === 'getting' ? (
                  <ActivityIndicator size="small" color={EDITOR.accent} style={{ transform: [{ scale: 0.7 }] }} />
                ) : going ? (
                  <CloudOffIcon size={13} color={EDITOR.accent} strokeWidth={2.4} />
                ) : (
                  <CheckIcon size={13} color={EDITOR.accent} strokeWidth={2.8} />
                )}
                <Text numberOfLines={1} style={{ flex: 1, color: going ? EDITOR.accent : EDITOR.soft, fontSize: 12, fontWeight: '600' }}>{shootStateText(status)}</Text>
              </View>
              {going && (
                <View style={{ height: 3, borderRadius: 999, backgroundColor: EDITOR.sheet, overflow: 'hidden', marginTop: 4 }}>
                  <View style={{ height: 3, width: `${Math.round((status.done / status.total) * 100)}%`, backgroundColor: EDITOR.accent }} />
                </View>
              )}
              {status.state === 'waiting-wifi' && going && (
                <Pressable
                  onPress={() => getShootNow(share.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`Get the other ${count(left)} now on mobile data, about ${formatBytes(status.bytesLeft)}`}
                  hitSlop={6}
                  style={({ pressed }) => ({ alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: EDITOR.sheet, opacity: pressed ? 0.8 : 1 })}
                >
                  <Text style={{ color: EDITOR.text, fontSize: 12, fontWeight: '700' }}>
                    Get the other {count(left)} now · about {formatBytes(status.bytesLeft)}
                  </Text>
                </Pressable>
              )}
            </View>
            <ChevronRightIcon size={18} color={EDITOR.muted} />
          </Pressable>
        );
      })}
      <Pressable
        onPress={() => setRulesOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`Download copies on: ${rules.mobileData ? 'Wi‑Fi and mobile data' : 'Wi‑Fi only'}`}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16, backgroundColor: EDITOR.raised, opacity: pressed ? 0.85 : 1 })}
      >
        <WifiIcon size={20} color={EDITOR.soft} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: EDITOR.text, fontSize: 15, fontWeight: '600' }}>Download copies</Text>
          <Text style={{ color: EDITOR.muted, fontSize: 12 }}>Edits, picks and stars go on any connection</Text>
        </View>
        <Text style={{ color: EDITOR.soft, fontSize: 13 }}>{rules.mobileData ? 'Wi‑Fi and mobile data' : 'Wi‑Fi only'}</Text>
        <ChevronRightIcon size={18} color={EDITOR.muted} />
      </Pressable>
      <View style={{ paddingTop: 14, gap: 8 }}>
        <Text style={{ color: EDITOR.muted, fontSize: 12, fontWeight: '700', letterSpacing: 0.6 }}>HOW IT GOES BACK AND FORTH</Text>
        {steps.map((step, i) => (
          <Text key={step} style={{ color: EDITOR.soft, fontSize: 13, lineHeight: 18 }}>
            {i + 1}. {step}
          </Text>
        ))}
        <Text style={{ color: EDITOR.muted, fontSize: 13, lineHeight: 18 }}>
          <Text style={{ color: EDITOR.text, fontWeight: '700' }}>Through Virgo</Text>, so it works anywhere: at the venue, at home, on the road. The computer and phone never need the same Wi‑Fi.
        </Text>
      </View>
      <CopiesSheet visible={rulesOpen} shoots={shoots} mobileData={rules.mobileData} onClose={() => setRulesOpen(false)} />
    </ScrollView>
  );
}

/** Board 231: where copies may come down, and one shoot now on mobile data. */
function CopiesSheet({ visible, shoots, mobileData, onClose }: { visible: boolean; shoots: readonly ShootStatus[]; mobileData: boolean; onClose: () => void }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const waiting = shoots.filter((status) => status.state === 'waiting-wifi' && status.done < status.total);
  const option = (on: boolean, label: string, detail: string, choose: boolean) => (
    <Pressable
      onPress={() => setCopiesOnMobileData(choose)}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      className={`flex-row items-center gap-3 px-3 py-2.5 rounded-xl ${on ? 'bg-muted' : ''}`}
    >
      <View className="flex-1">
        <Text className={`text-foreground text-[15px] leading-5 ${on ? 'font-bold' : 'font-medium'}`}>{label}</Text>
        <Text className="text-muted-foreground text-[12px] leading-4">{detail}</Text>
      </View>
      {on && <CheckIcon size={18} color={palette.primary} strokeWidth={2.6} />}
    </Pressable>
  );
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <View style={{ paddingHorizontal: 12, paddingBottom: 16, gap: 4 }}>
        <Text accessibilityRole="header" className="text-foreground text-[19px] font-bold px-2 pt-1 pb-2">
          Download copies on
        </Text>
        {option(!mobileData, 'Wi‑Fi only', 'Copies wait until this phone is on Wi‑Fi.', false)}
        {option(mobileData, 'Wi‑Fi and mobile data', 'Copies come down anywhere, about 1 MB each.', true)}
        <Text className="text-muted-foreground text-[13px] leading-[18px] px-2 pt-2">
          Edits, picks and stars always go, on any connection. They’re tiny.
        </Text>
        {waiting.map((status) => (
          <Pressable
            key={status.shoot.share.id}
            onPress={() => {
              getShootNow(status.shoot.share.id);
              onClose();
            }}
            accessibilityRole="button"
            className="mt-3 px-4 py-3 rounded-2xl bg-primary active:opacity-60"
          >
            <Text className="text-primary-foreground text-[15px] font-bold text-center">Get {status.shoot.share.name} now</Text>
            <Text className="text-primary-foreground text-[12px] text-center opacity-80">
              Just this once · {count(status.total - status.done)} copies · about {formatBytes(status.bytesLeft)} of mobile data
            </Text>
          </Pressable>
        ))}
      </View>
    </BottomSheet>
  );
}

/** One shoot from the computer: its copies, culled and edited here. */
function ShootGrid({ status, filter, bottom, onBack }: { status: ShootStatus | null; filter: Filter; bottom: number; onBack: () => void }) {
  const outbox = useEditsOutbox();
  const [refreshing, setRefreshing] = useState(false);
  const waiting = useMemo(() => new Set(outbox.map((entry) => entry.key)), [outbox]);
  const items = useMemo(() => {
    if (!status) return [];
    const { shoot } = status;
    return shoot.items
      .map((item) => markedItem(shoot, item))
      .filter((item) => shootPasses(filter, item, !!item.editedAt || !!shoot.edits[item.key]?.recipe || waiting.has(item.key)));
  }, [status, filter, waiting]);
  const rows = useMemo(() => {
    const out: ShootItem[][] = [];
    for (let i = 0; i < items.length; i += COLUMNS) out.push(items.slice(i, i + COLUMNS));
    return out;
  }, [items]);
  if (!status) {
    return (
      <View style={{ alignItems: 'center', paddingTop: 48, paddingHorizontal: 32, gap: 14 }}>
        <Text style={{ color: EDITOR.muted, fontSize: 15, textAlign: 'center' }}>This shoot isn’t on the phone any more. The computer stopped sending it.</Text>
        <Pressable className="active:opacity-60" onPress={onBack} accessibilityRole="button">
          <Text style={{ color: EDITOR.accent, fontSize: 15, fontWeight: '700' }}>See the other shoots</Text>
        </Pressable>
      </View>
    );
  }
  const { shoot } = status;
  const open = (item: ShootItem) => {
    handToShootLoupe(items.map((entry) => entry.localId));
    router.push(`/photo-editor/shoot?share=${encodeURIComponent(shoot.share.id)}&index=${items.findIndex((entry) => entry.localId === item.localId)}`);
  };
  return (
    <FlatList
      data={rows}
      keyExtractor={(row) => row[0].key}
      contentContainerStyle={{ paddingBottom: bottom }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void syncComputerShoots({ force: true }).finally(() => setRefreshing(false));
          }}
          tintColor="#FFFFFF"
        />
      }
      ListHeaderComponent={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingBottom: 8 }}>
          <MonitorIcon size={14} color={EDITOR.muted} />
          <Text numberOfLines={1} style={{ flex: 1, color: EDITOR.muted, fontSize: 12 }}>
            {shootStateText(status)} · from {shoot.share.computer ?? 'the computer'}
          </Text>
          <Pressable className="active:opacity-60" onPress={onBack} accessibilityRole="button" hitSlop={8}>
            <Text style={{ color: EDITOR.accent, fontSize: 13, fontWeight: '700' }}>All shoots</Text>
          </Pressable>
        </View>
      }
      ListEmptyComponent={
        <Text style={{ color: EDITOR.muted, fontSize: 15, textAlign: 'center', marginTop: 48, paddingHorizontal: 32 }}>
          {shoot.items.length ? 'No photos match this.' : 'Nothing here yet. It fills in as the computer sends copies.'}
        </Text>
      }
      renderItem={({ item: row }) => (
        <View style={{ flexDirection: 'row', gap: GAP, marginBottom: GAP }}>
          {row.map((item) => {
            const thumb = shootThumb(item.key) ?? item.thumbnailUrl;
            const edited = !!item.editedAt || !!shoot.edits[item.key]?.recipe || waiting.has(item.key);
            const here = shoot.copies[item.key] !== undefined;
            const label = [item.name, item.flag === 1 ? 'picked' : item.flag === -1 ? 'rejected' : null, item.rating ? `${item.rating} stars` : null, edited ? 'edited' : null, here ? null : 'not on the phone yet'];
            return (
              <Pressable className="active:opacity-60"
                key={item.key}
                onPress={() => open(item)}
                accessibilityRole="imagebutton"
                accessibilityLabel={label.filter(Boolean).join(', ')}
                style={{ flex: 1, aspectRatio: 1, backgroundColor: EDITOR.raised }}
              >
                {thumb && <Image source={{ uri: thumb }} contentFit="cover" recyclingKey={item.key} transition={80} style={{ width: '100%', height: '100%', opacity: item.flag === -1 ? 0.35 : here ? 1 : 0.6 }} />}
                {item.flag === 1 && (
                  <View style={{ position: 'absolute', left: 4, top: 4, width: 18, height: 18, borderRadius: 999, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}>
                    <CheckIcon size={11} color="#141210" strokeWidth={3} />
                  </View>
                )}
                <View style={{ position: 'absolute', right: 4, bottom: 4, flexDirection: 'row', gap: 3 }}>
                  {!here && <Badge icon={CloudIcon} />}
                  {edited && <Badge icon={SlidersHorizontalIcon} />}
                </View>
                {item.rating > 0 && (
                  <Text style={{ position: 'absolute', left: 5, bottom: 3, color: '#E8C36A', fontSize: 10, fontWeight: '800', textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 3 }}>
                    {'★'.repeat(item.rating)}
                  </Text>
                )}
              </Pressable>
            );
          })}
          {Array.from({ length: COLUMNS - row.length }, (_, i) => (
            <View key={`gap-${i}`} style={{ flex: 1 }} />
          ))}
        </View>
      )}
    />
  );
}
