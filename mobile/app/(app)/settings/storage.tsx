import { View, Text, ScrollView, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import {
  HardDriveIcon, CloudIcon, ImageIcon, VideoIcon,
  MusicIcon, ChevronRightIcon, ShieldIcon, ZapIcon, FileIcon, DownloadIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { downloadsPaused, formatBytes, type UsageSummary } from '@/src/api';
import { useStorageBreakdown, useUnassignedFiles, useUsage, useTheme } from '@/src/hooks';
import { useShowsPlans } from '@/src/lib/apple-purchases';
import { LoadFailed } from '@/components/LoadFailed';
import { ChatStorageSection } from '@/components/chat/files/ChatStorageSection';
import { ScreenHeader } from '@/components/ScreenHeader';
import { CHART_COLORS, PALETTES, type Palette } from '@/theme';

cssInterop(HardDriveIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(CloudIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(ImageIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(VideoIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(MusicIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(ChevronRightIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(ShieldIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(ZapIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(FileIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(DownloadIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/**
 * Presentation for each media kind the API reports. Colours are read from the
 * palette when drawn, so they follow light and dark like the rest of the app.
 */
const TYPE_META: Record<string, { label: string; icon: typeof ImageIcon; color: (p: Palette) => string }> = {
  image: { label: 'Photos', icon: ImageIcon, color: (p) => p.primary },
  video: { label: 'Videos', icon: VideoIcon, color: (p) => p.accent },
  audio: { label: 'Audio', icon: MusicIcon, color: () => CHART_COLORS.brown },
  other: { label: 'Other', icon: FileIcon, color: (p) => p.mutedForeground },
};

/** Album row colours, cycled — the API returns names and sizes, not colours. */
function albumColors(p: Palette): string[] {
  return [p.primary, p.accent, CHART_COLORS.brown, CHART_COLORS.green, CHART_COLORS.blue, p.mutedForeground];
}

export default function StorageOverviewScreen() {
  // Plans only where one can be bought: see useShowsPlans.
  const showsPlans = useShowsPlans();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const albumColor = albumColors(palette);
  // Every number on this screen used to be hardcoded — 254.4 GB of 512 GB with
  // an invented workspace breakdown, shown identically to every account.
  const {
    storageUsedBytes,
    storageLimitBytes,
    storageFraction,
    usage,
    loadFailed: usageFailed,
    refetch: refetchUsage,
  } = useUsage();
  const {
    breakdown,
    data: breakdownData,
    loadFailed: breakdownFailed,
    refetch: refetchBreakdown,
  } = useStorageBreakdown();
  // Files in no album: still billed, and only reachable from here.
  const { total: unfiled } = useUnassignedFiles();
  // A failed load drew zeros and "Nothing stored yet" — a confident claim
  // about somebody's files, made from a request that never arrived.
  const failed = (usageFailed && !usage) || (breakdownFailed && !breakdownData);

  const usedPct = Math.round(storageFraction * 100);
  const remainingBytes =
    storageLimitBytes != null ? Math.max(storageLimitBytes - storageUsedBytes, 0) : null;
  const fileCount = usage?.storage.fileCount ?? 0;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 120 }}>
        {/* Header */}
        <ScreenHeader title="Storage" subtitle="Manage your cloud storage" />

        {failed && (
          <View className="mx-5 mt-4 bg-card rounded-2xl">
            <LoadFailed
              what="your storage"
              onRetry={() => {
                void refetchUsage();
                void refetchBreakdown();
              }}
              compact
            />
          </View>
        )}

        {/* The gauge only for figures that arrived: 0 B of a default is not one. */}
        {usage ? (
          <>
            {/* Hero gauge. The old version layered a fixed 45°-rotated arc over the
                ring, so the graphic showed the same amount whatever the real usage
                was — only the linear bar below tracks the number. */}
            <View className="mx-5 mt-4 bg-card rounded-3xl p-6 items-center" style={{ shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 14, shadowOffset: { width: 0, height: 5 }, elevation: 5 }}>
              <View className="items-center justify-center mb-4" style={{ width: 140, height: 140, borderRadius: 70, borderWidth: 14, borderColor: palette.muted }}>
                <Text className="text-foreground text-display font-extrabold">
                  {storageLimitBytes != null ? usedPct : fileCount}
                  <Text className="text-muted-foreground text-heading">{storageLimitBytes != null ? '%' : ''}</Text>
                </Text>
                <Text className="text-muted-foreground text-meta mt-0.5">
                  {storageLimitBytes != null ? 'used' : `file${fileCount === 1 ? '' : 's'}`}
                </Text>
              </View>
              <Text className="text-foreground text-heading font-bold">
                {formatBytes(storageUsedBytes)}
                {storageLimitBytes != null && (
                  <Text className="text-muted-foreground text-meta font-medium"> of {formatBytes(storageLimitBytes)}</Text>
                )}
              </Text>
              {storageLimitBytes != null && (
                <>
                  <View className="w-full h-2.5 bg-muted rounded-full mt-4 overflow-hidden">
                    <View className="h-full rounded-full" style={{ width: `${usedPct}%`, backgroundColor: usedPct > 80 ? palette.destructive : palette.primary }} />
                  </View>
                  <Text className="text-muted-foreground text-meta mt-2 font-medium">
                    {formatBytes(remainingBytes ?? 0)} remaining
                  </Text>
                  {/* Where the extra came from. Without this the ceiling silently
                      changes after claiming a reward, and a limit that moved for
                      no visible reason reads as a bug. */}
                  {!!usage?.bonus?.storageBytes && (
                    <Text className="text-muted-foreground text-meta mt-1">
                      Includes {formatBytes(usage.bonus.storageBytes)} from rewards
                    </Text>
                  )}
                </>
              )}
            </View>

            {usage.downloads ? <ClientDownloads downloads={usage.downloads} /> : null}

            {/* Albums against what you sent in chats from your phone, and the
                chats using the most: each one opens what you sent there. */}
            <ChatStorageSection usedBytes={storageUsedBytes} limitBytes={storageLimitBytes} />
          </>
        ) : null}

        {/* Upgrade CTA. Only where a plan can be bought: see useShowsPlans. */}
        {showsPlans && (
          <Pressable onPress={() => router.push('/settings/storage/plans')}
            accessibilityRole="button"
            className="mx-5 mt-4 bg-action rounded-2xl p-4 flex-row items-center justify-center gap-2 active:scale-[0.97]"
            style={{ shadowColor: palette.action, shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 4 }}>
            <ZapIcon size={18} className="text-action-foreground" />
            <Text className="text-action-foreground text-control font-bold">Upgrade storage</Text>
          </Pressable>
        )}

        {unfiled > 0 && (
          <Pressable
            onPress={() => router.push('/settings/storage/unfiled')}
            accessibilityRole="button"
            className="mx-5 mt-4 bg-card rounded-2xl p-4 flex-row items-center gap-3 active:scale-[0.97]"
            style={{ shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
          >
            <View className="flex-1">
              <Text className="text-foreground text-body font-semibold">Not in an album</Text>
              <Text className="text-muted-foreground text-meta mt-0.5">
                {unfiled} {unfiled === 1 ? 'file' : 'files'} still counted in your storage
              </Text>
            </View>
            <Text className="text-primary text-meta font-bold">Review</Text>
          </Pressable>
        )}

        {/* Media type breakdown */}
        <View className="px-5 mt-6">
          <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-3 ml-1">Media breakdown</Text>
          <View className="bg-card rounded-2xl p-4 gap-4" style={{ shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}>
            {breakdown.byType.length === 0 ? (
              <Text className="text-muted-foreground text-meta text-center py-2">
                {breakdownData ? 'Nothing stored yet.' : breakdownFailed ? 'Couldn’t load this.' : 'Loading…'}
              </Text>
            ) : (
              breakdown.byType.map((row) => {
                const meta = TYPE_META[row.kind] ?? TYPE_META.other;
                const Icon = meta.icon;
                const color = meta.color(palette);
                const pct = storageUsedBytes > 0 ? (row.bytes / storageUsedBytes) * 100 : 0;
                return (
                  <View key={row.kind}>
                    <View className="flex-row items-center justify-between mb-1.5">
                      <View className="flex-row items-center gap-2">
                        <View style={{ width: 24, height: 24, borderRadius: 8, backgroundColor: `${color}18`, alignItems: 'center', justifyContent: 'center' }}>
                          <Icon size={12} color={color} />
                        </View>
                        <Text className="text-foreground text-body font-semibold">{meta.label}</Text>
                      </View>
                      <Text className="text-foreground text-body font-bold">{formatBytes(row.bytes)}</Text>
                    </View>
                    <View className="h-1.5 bg-muted rounded-full overflow-hidden">
                      <View className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: color }} />
                    </View>
                  </View>
                );
              })
            )}
          </View>
        </View>

        {/* Album breakdown. Files are attached to albums, not workspaces, so
            this reports the level the data actually has. */}
        <View className="px-5 mt-6">
          <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-3 ml-1">Album breakdown</Text>
          <View className="bg-card rounded-2xl overflow-hidden" style={{ shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}>
            {breakdown.byAlbum.length === 0 ? (
              <Text className="text-muted-foreground text-meta text-center py-5">
                {breakdownData ? 'Nothing stored yet.' : breakdownFailed ? 'Couldn’t load this.' : 'Loading…'}
              </Text>
            ) : (
              breakdown.byAlbum.map((row, i) => (
                <Pressable
                  key={row.albumId ?? 'unfiled'}
                  onPress={row.albumId ? () => router.push(`/albums/${row.albumId}`) : undefined}
                  disabled={!row.albumId}
                  accessibilityRole={row.albumId ? 'button' : undefined}
                  className="flex-row items-center gap-3 px-4 py-3 active:opacity-60"
                  style={i < breakdown.byAlbum.length - 1 ? { borderBottomWidth: 1, borderBottomColor: palette.muted } : undefined}
                >
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: albumColor[i % albumColor.length] }} />
                  <Text className="text-foreground text-body flex-1" numberOfLines={1}>
                    {row.name ?? 'Not in an album'}
                  </Text>
                  <Text className="text-foreground text-body font-bold">{formatBytes(row.bytes)}</Text>
                </Pressable>
              ))
            )}
          </View>
        </View>

        {/* Wipe lives on the Sync & Storage screen; link rather than duplicate. */}
        <Pressable onPress={() => router.push('/settings/sync')}
          accessibilityRole="button"
          className="mx-5 mt-6 bg-card rounded-2xl p-4 flex-row items-center gap-4 active:scale-[0.97]"
          style={{ shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}>
          <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: `${palette.warning}18` }}>
            <CloudIcon size={18} color={palette.warning} />
          </View>
          <View className="flex-1">
            <Text className="text-foreground text-body font-semibold">Sync & storage</Text>
            <Text className="text-muted-foreground text-meta mt-0.5">Manage or wipe your cloud data</Text>
          </View>
          <ChevronRightIcon size={14} className="text-muted-foreground" />
        </Pressable>

        {/* Was "Billing History", a screen of invented paid invoices against a
            card nobody had entered. Plans is the real destination until there
            is a billing backend with history to read. On a phone it is "Your
            plan" and compares nothing: see useShowsPlans. */}
        <Pressable onPress={() => router.push('/settings/storage/plans')}
          accessibilityRole="button"
          className="mx-5 mt-6 bg-card rounded-2xl p-4 flex-row items-center gap-4 active:scale-[0.97]"
          style={{ shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}>
          <View className="w-10 h-10 rounded-xl bg-primary/10 items-center justify-center">
            <ShieldIcon size={18} className="text-primary" />
          </View>
          <View className="flex-1">
            <Text className="text-foreground text-body font-semibold">
              {showsPlans ? 'Plans' : 'Your plan'}
            </Text>
            <Text className="text-muted-foreground text-meta mt-0.5">
              {showsPlans
                ? 'Compare storage and workspace limits'
                : 'What your plan includes'}
            </Text>
          </View>
          <ChevronRightIcon size={14} className="text-muted-foreground" />
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

/**
 * What your client links delivered this month, against the plan's allowance:
 * each file once, however many times clients download it.
 *
 * It was on the web's Storage page only, so on a phone the first sign of the
 * allowance was a client's screenshot of "Downloads are paused". Past the
 * limit, galleries still open; new downloads wait for the reset, so it says
 * when that is.
 */
function ClientDownloads({ downloads }: { downloads: NonNullable<UsageSummary['downloads']> }) {
  const { usedBytes, limitBytes, resetsAt, extraBytes } = downloads;
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const paused = downloadsPaused(downloads);
  const pct = limitBytes ? Math.min(100, Math.round((usedBytes / limitBytes) * 100)) : 0;
  // The reset is midnight UTC on the 1st; named in UTC so it reads "Nov 1"
  // everywhere rather than "Oct 31" west of Greenwich.
  const reset = new Date(resetsAt).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

  return (
    <View
      className="mx-5 mt-4 bg-card rounded-2xl p-4"
      style={{ shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
    >
      <View className="flex-row items-center gap-3">
        <View className={`w-9 h-9 rounded-xl items-center justify-center ${paused ? 'bg-destructive/10' : 'bg-primary/10'}`}>
          <DownloadIcon size={17} className={paused ? 'text-destructive' : 'text-primary'} />
        </View>
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-body font-semibold">Client downloads</Text>
          <Text className={`text-meta mt-0.5 ${paused ? 'text-destructive font-semibold' : 'text-muted-foreground'}`}>
            {paused ? `Paused until ${reset}` : `Resets ${reset}`}
          </Text>
        </View>
        <Text className="text-foreground text-body font-bold">
          {formatBytes(usedBytes)}
          {limitBytes != null && (
            <Text className="text-muted-foreground text-meta font-medium"> of {formatBytes(limitBytes)}</Text>
          )}
        </Text>
      </View>
      {limitBytes != null && (
        <View className="w-full h-2 bg-muted rounded-full mt-3 overflow-hidden">
          <View
            className="h-full rounded-full"
            style={{ width: `${pct}%`, backgroundColor: pct >= 80 ? palette.destructive : palette.primary }}
          />
        </View>
      )}
      <Text className="text-muted-foreground text-meta mt-3 leading-[18px]">
        {paused
          ? 'Your galleries still open, and downloads already under way finish. New downloads from your client links start again when the month resets.'
          : 'Each file counts once a month, however many times your clients download it. At the limit, new downloads pause until it resets.'}
      </Text>
      {!!extraBytes && (
        <Text className="text-muted-foreground text-meta mt-1.5">
          Includes {formatBytes(extraBytes)} extra from Virgo for this month.
        </Text>
      )}
    </View>
  );
}
