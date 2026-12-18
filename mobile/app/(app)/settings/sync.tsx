import { View, Text, Pressable, Alert, TextInput, ActivityIndicator } from 'react-native';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useState } from 'react';
import {
  CloudIcon,
  HardDriveIcon,
  ImageIcon,
  VideoIcon,
  MusicIcon,
  FileIcon,
  RefreshCwIcon,
  Trash2Icon,
  AlertTriangleIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { formatBytes } from '@/src/api';
import { useStorageBreakdown, useUsage, useWipeStorage, useTheme } from '@/src/hooks';
import { LoadFailed } from '@/components/LoadFailed';
import { usePlaceholderColor } from '@/components/Form';
import { HeaderIconButton, ScreenHeader } from '@/components/ScreenHeader';
import { CHART_COLORS, PALETTES, type Palette } from '@/theme';

cssInterop(CloudIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(HardDriveIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(ImageIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(VideoIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(MusicIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(FileIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(RefreshCwIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(Trash2Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(AlertTriangleIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/** The Storage screen's colours for each kind, read from the palette when drawn. */
const TYPE_META: Record<string, { label: string; icon: typeof ImageIcon; color: (p: Palette) => string }> = {
  image: { label: 'Photos', icon: ImageIcon, color: (p) => p.primary },
  video: { label: 'Videos', icon: VideoIcon, color: (p) => p.accent },
  audio: { label: 'Audio', icon: MusicIcon, color: () => CHART_COLORS.brown },
  other: { label: 'Other', icon: FileIcon, color: (p) => p.mutedForeground },
};

/** Typed into the confirmation box before the wipe is allowed to run. */
const CONFIRM_WORD = 'DELETE';

/**
 * Sync & Storage.
 *
 * The Profile tab linked here with no route — the row rendered a chevron and
 * did nothing when tapped. Everything shown is read from the API; nothing on
 * this screen is illustrative.
 */
export default function SyncStorageScreen() {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const placeholder = usePlaceholderColor();
  const {
    storageUsedBytes,
    storageLimitBytes,
    storageFraction,
    usage,
    isFetching: usageFetching,
    loadFailed: usageFailed,
    refetch: refetchUsage,
  } = useUsage();
  const {
    breakdown,
    data: breakdownData,
    isFetching: breakdownFetching,
    loadFailed: breakdownFailed,
    refetch: refetchBreakdown,
  } = useStorageBreakdown();
  // See the Storage screen: a failed load is not an empty account.
  const failed = (usageFailed && !usage) || (breakdownFailed && !breakdownData);
  const wipe = useWipeStorage();

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');

  const isRefreshing = usageFetching || breakdownFetching;
  const fileCount = usage?.storage.fileCount ?? 0;
  const hasFiles = fileCount > 0;

  const refresh = () => {
    refetchUsage();
    refetchBreakdown();
  };

  const runWipe = () => {
    wipe.mutate(undefined, {
      onSuccess: (result) => {
        setConfirmOpen(false);
        setConfirmText('');
        // Report what actually happened. A partial failure leaves objects in
        // the bucket, and saying "all deleted" would be untrue.
        if (result.failed > 0) {
          Alert.alert(
            'Partly wiped',
            `Deleted ${result.deleted} file${result.deleted === 1 ? '' : 's'} ` +
              `(${formatBytes(result.freedBytes)}). ${result.failed} couldn’t be ` +
              `deleted and still count against your storage. Try again.`,
          );
        } else {
          Alert.alert(
            'Storage wiped',
            `Deleted ${result.deleted} file${result.deleted === 1 ? '' : 's'}, ` +
              `freeing ${formatBytes(result.freedBytes)}.`,
          );
        }
      },
      onError: () =>
        Alert.alert('Error', 'Couldn’t wipe storage. Please try again.'),
    });
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      {/* Lifts the form above the keyboard. Without this the fields nearest
          the bottom sat underneath it on iOS with no way to scroll to them. */}
      <KeyboardFrame>

      <KeyboardScroll
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 60 }}
        keyboardShouldPersistTaps="handled"
      >
        {/* Header */}
        <ScreenHeader
          title="Sync & storage"
          right={
            isRefreshing ? (
              <View className="w-11 h-11 items-center justify-center" accessibilityLabel="Refreshing">
                <ActivityIndicator size="small" color={palette.primary} />
              </View>
            ) : (
              <HeaderIconButton icon={RefreshCwIcon} label="Refresh" onPress={refresh} />
            )
          }
        />

        {failed && (
          <View className="mx-5 mt-4 bg-card rounded-2xl">
            <LoadFailed what="your storage" onRetry={refresh} compact />
          </View>
        )}

        {/* Cloud usage */}
        <View className="px-5 mt-4" style={usage ? undefined : { display: 'none' }}>
          <View
            className="bg-card rounded-3xl p-5"
            style={{ shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
          >
            <View className="flex-row items-center gap-3">
              <View className="w-11 h-11 rounded-2xl items-center justify-center" style={{ backgroundColor: `${palette.warning}18` }}>
                <CloudIcon size={20} color={palette.warning} />
              </View>
              <View className="flex-1">
                <Text className="text-foreground text-control font-bold">Cloud storage</Text>
                <Text className="text-muted-foreground text-meta mt-0.5">
                  {fileCount} file{fileCount === 1 ? '' : 's'} across all albums
                </Text>
              </View>
            </View>

            <View className="flex-row items-baseline gap-1.5 mt-4">
              <Text className="text-foreground text-display font-bold tracking-tight">
                {formatBytes(storageUsedBytes)}
              </Text>
              <Text className="text-muted-foreground text-meta font-medium">
                {storageLimitBytes != null ? `of ${formatBytes(storageLimitBytes)}` : 'used'}
              </Text>
            </View>

            {storageLimitBytes != null && (
              <View className="h-2 bg-muted rounded-full overflow-hidden mt-3">
                <View
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.round(storageFraction * 100)}%`,
                    backgroundColor: storageFraction > 0.9 ? palette.destructive : palette.primary,
                  }}
                />
              </View>
            )}

            <Pressable
              onPress={() => router.push('/settings/storage')}
              accessibilityRole="button"
              className="mt-4 rounded-2xl py-3 items-center active:scale-[0.97]"
              style={{ backgroundColor: `${palette.primary}14` }}
            >
              <Text className="text-primary text-body font-bold">View storage details</Text>
            </Pressable>
          </View>
        </View>

        {/* By media type */}
        <View className="px-5 mt-6">
          <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
            By type
          </Text>
          <View
            className="bg-card rounded-2xl overflow-hidden"
            style={{ shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
          >
            {breakdown.byType.length === 0 ? (
              <View className="px-4 py-5">
                <Text className="text-muted-foreground text-meta text-center">
                  {breakdownData ? 'Nothing stored yet.' : breakdownFailed ? 'Couldn’t load this.' : 'Loading…'}
                </Text>
              </View>
            ) : (
              breakdown.byType.map((row, i) => {
                const meta = TYPE_META[row.kind] ?? TYPE_META.other;
                const Icon = meta.icon;
                const color = meta.color(palette);
                const pct = storageUsedBytes > 0 ? (row.bytes / storageUsedBytes) * 100 : 0;
                return (
                  <View
                    key={row.kind}
                    className="px-4 py-3.5 flex-row items-center gap-3"
                    style={i < breakdown.byType.length - 1 ? { borderBottomWidth: 1, borderBottomColor: palette.muted } : undefined}
                  >
                    <View className="w-8 h-8 rounded-xl items-center justify-center" style={{ backgroundColor: `${color}14` }}>
                      <Icon size={15} color={color} />
                    </View>
                    <View className="flex-1">
                      <Text className="text-foreground text-body font-semibold">{meta.label}</Text>
                      <Text className="text-muted-foreground text-meta mt-0.5">
                        {row.files} file{row.files === 1 ? '' : 's'} · {Math.round(pct)}%
                      </Text>
                    </View>
                    <Text className="text-foreground text-body font-semibold">
                      {formatBytes(row.bytes)}
                    </Text>
                  </View>
                );
              })
            )}
          </View>
        </View>

        {/* By album */}
        <View className="px-5 mt-6">
          <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
            By album
          </Text>
          <View
            className="bg-card rounded-2xl overflow-hidden"
            style={{ shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
          >
            {breakdown.byAlbum.length === 0 ? (
              <View className="px-4 py-5">
                <Text className="text-muted-foreground text-meta text-center">
                  {breakdownData ? 'Nothing stored yet.' : breakdownFailed ? 'Couldn’t load this.' : 'Loading…'}
                </Text>
              </View>
            ) : (
              breakdown.byAlbum.map((row, i) => (
                <Pressable
                  key={row.albumId ?? 'unfiled'}
                  onPress={row.albumId ? () => router.push(`/albums/${row.albumId}`) : undefined}
                  disabled={!row.albumId}
                  accessibilityRole={row.albumId ? 'button' : undefined}
                  className="px-4 py-3.5 flex-row items-center gap-3 active:opacity-60"
                  style={i < breakdown.byAlbum.length - 1 ? { borderBottomWidth: 1, borderBottomColor: palette.muted } : undefined}
                >
                  <View className="w-8 h-8 rounded-xl items-center justify-center" style={{ backgroundColor: `${palette.primary}14` }}>
                    <HardDriveIcon size={15} color={palette.primary} />
                  </View>
                  <View className="flex-1">
                    {/* A null album name means the file was uploaded before an
                        album was chosen, so it belongs to none. */}
                    <Text className="text-foreground text-body font-semibold">
                      {row.name ?? 'Not in an album'}
                    </Text>
                    <Text className="text-muted-foreground text-meta mt-0.5">
                      {row.files} file{row.files === 1 ? '' : 's'}
                    </Text>
                  </View>
                  <Text className="text-foreground text-body font-semibold">
                    {formatBytes(row.bytes)}
                  </Text>
                </Pressable>
              ))
            )}
          </View>
        </View>

        {/* Danger zone */}
        <View className="px-5 mt-8">
          <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
            Danger zone
          </Text>
          <View
            className="rounded-2xl p-4"
            style={{ backgroundColor: `${palette.destructive}10`, borderWidth: 1, borderColor: `${palette.destructive}33` }}
          >
            <View className="flex-row items-center gap-2">
              <AlertTriangleIcon size={16} color={palette.destructive} />
              <Text className="text-destructive text-body font-bold">Wipe all cloud data</Text>
            </View>
            <Text className="text-destructive text-meta mt-2 leading-[18px]">
              Permanently deletes every photo, video and audio file you have
              stored — across all workspaces and albums. Your albums and
              workspaces stay, but they will be empty. This cannot be undone.
            </Text>

            {!confirmOpen ? (
              <Pressable
                onPress={() => setConfirmOpen(true)}
                disabled={!hasFiles}
                accessibilityRole="button"
                accessibilityState={{ disabled: !hasFiles }}
                className="mt-3 rounded-xl py-3 items-center flex-row justify-center gap-2 active:scale-[0.97]"
                style={{ backgroundColor: hasFiles ? palette.destructiveSolid : `${palette.destructiveSolid}55` }}
              >
                <Trash2Icon size={15} color={palette.destructiveForeground} />
                <Text className="text-destructive-foreground text-body font-bold">
                  {hasFiles
                    ? `Wipe ${fileCount} file${fileCount === 1 ? '' : 's'} (${formatBytes(storageUsedBytes)})`
                    : usage
                      ? 'Nothing to wipe'
                      : 'Storage not loaded'}
                </Text>
              </Pressable>
            ) : (
              <View className="mt-3">
                <Text className="text-destructive text-meta font-semibold mb-2">
                  Type {CONFIRM_WORD} to confirm
                </Text>
                <TextInput
                  value={confirmText}
                  onChangeText={setConfirmText}
                  placeholder={CONFIRM_WORD}
                  placeholderTextColor={placeholder}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  editable={!wipe.isPending}
                  className="bg-card border border-input rounded-xl px-4 py-3 text-foreground text-control"
                  style={{ borderWidth: 1, borderColor: `${palette.destructive}44` }}
                />
                <View className="flex-row gap-2 mt-3">
                  <Pressable
                    onPress={() => { setConfirmOpen(false); setConfirmText(''); }}
                    disabled={wipe.isPending}
                    accessibilityRole="button"
                    className="flex-1 bg-card rounded-xl py-3 items-center active:scale-[0.97]"
                  >
                    <Text className="text-foreground text-body font-semibold">Cancel</Text>
                  </Pressable>
                  <Pressable
                    onPress={runWipe}
                    disabled={confirmText.trim() !== CONFIRM_WORD || wipe.isPending}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: confirmText.trim() !== CONFIRM_WORD || wipe.isPending, busy: wipe.isPending }}
                    className="flex-1 rounded-xl py-3 items-center flex-row justify-center gap-2 active:scale-[0.97]"
                    style={{
                      backgroundColor:
                        confirmText.trim() === CONFIRM_WORD && !wipe.isPending
                          ? palette.destructiveSolid
                          : `${palette.destructiveSolid}55`,
                    }}
                  >
                    {wipe.isPending && <ActivityIndicator size="small" color={palette.destructiveForeground} />}
                    <Text className="text-destructive-foreground text-body font-bold">
                      {wipe.isPending ? 'Wiping…' : 'Wipe everything'}
                    </Text>
                  </Pressable>
                </View>
              </View>
            )}
          </View>
        </View>
      </KeyboardScroll>
          </KeyboardFrame>
    </SafeAreaView>
  );
}
