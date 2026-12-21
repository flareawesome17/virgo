import { useEffect, useRef, useState, type ReactNode } from 'react';
import { View, Text, Pressable, TextInput, ActivityIndicator, RefreshControl, type ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ChevronRightIcon,
  CloudIcon,
  CloudOffIcon,
  DownloadIcon,
  FolderIcon,
  ImageIcon,
  InboxIcon,
  Trash2Icon,
  ZapIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { downloadsPaused, formatBytes, MEDIA_AUTO_LOAD_LABEL, type UsageSummary } from '@/src/api';
import {
  useOffline,
  useStorageBreakdown,
  useUnassignedFiles,
  useUsage,
  useWipeStorage,
  useTheme,
} from '@/src/hooks';
import { useMediaAutoLoad } from '@/src/hooks/useConnectionQuality';
import { useShowsPlans } from '@/src/lib/apple-purchases';
import { toast, toastError } from '@/src/lib/toast';
import { LoadFailed } from '@/components/LoadFailed';
import { ChatStorageSection } from '@/components/chat/files/ChatStorageSection';
import { MediaAutoLoadSheet } from '@/components/chat/MediaAutoLoadSheet';
import { KeyboardFrame, KeyboardScroll, useKeyboardReveal } from '@/components/KeyboardForm';
import { usePlaceholderColor } from '@/components/Form';
import { ScreenHeader } from '@/components/ScreenHeader';
import { CHART_COLORS, PALETTES, type Palette } from '@/theme';

for (const Icon of [ChevronRightIcon, DownloadIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * Each media kind the API reports, in the order the bar draws them. Colours
 * are read from the palette when drawn, so they follow light and dark.
 */
const KINDS: { kind: string; label: string; color: (p: Palette) => string }[] = [
  { kind: 'image', label: 'Photos', color: (p) => p.primary },
  { kind: 'video', label: 'Films', color: (p) => p.accent },
  { kind: 'audio', label: 'Audio', color: () => CHART_COLORS.blue },
  { kind: 'other', label: 'Other', color: (p) => p.mutedForeground },
];

/** Albums shown before "Show all". */
const TOP_ALBUMS = 5;

/** Typed into the confirmation box before the wipe is allowed to run. */
const CONFIRM_WORD = 'DELETE';

/** "Free", "Freelance": `pro` predates the rename and carries the freelance limits. */
function planWord(plan: string): string {
  const name = plan === 'pro' ? 'freelance' : plan;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * Storage: one screen (board 301).
 *
 * Settings had Storage, and Sync & storage behind it, with the same
 * breakdowns under four names, and the only way to delete everything was the
 * second of them. Now it is one: what uses the space, the biggest albums, what
 * your client links and chats take, this phone's settings, the plan, and last,
 * behind the same typed confirmation as before, deleting all of it.
 *
 * `?focus=delete` opens it scrolled to that last row: Privacy's "Delete my
 * cloud media" comes here.
 */
export default function StorageScreen() {
  const showsPlans = useShowsPlans();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { focus } = useLocalSearchParams<{ focus?: string }>();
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
  const { isOffline } = useOffline();
  const { setting: mediaSetting } = useMediaAutoLoad();
  const [mediaOpen, setMediaOpen] = useState(false);
  const [allAlbums, setAllAlbums] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // A failed load drew zeros and "Nothing stored yet" — a confident claim
  // about somebody's files, made from a request that never arrived.
  const failed = (usageFailed && !usage) || (breakdownFailed && !breakdownData);

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([refetchUsage(), refetchBreakdown()]);
    setRefreshing(false);
  };

  // Opened at the delete row: scrolled there, and kept there while the
  // sections above it load and push it down, until the person scrolls.
  const scrollRef = useRef<ScrollView>(null);
  const [cleanupY, setCleanupY] = useState<number | null>(null);
  const focusPending = useRef(focus === 'delete');
  useEffect(() => {
    if (!focusPending.current || cleanupY === null) return;
    const timer = setTimeout(() => {
      if (focusPending.current) scrollRef.current?.scrollTo({ y: Math.max(cleanupY - 12, 0), animated: true });
    }, 120);
    return () => clearTimeout(timer);
  }, [cleanupY]);

  const albums = breakdown.byAlbum.filter((row) => row.albumId !== null);
  const shownAlbums = allAlbums ? albums : albums.slice(0, TOP_ALBUMS);
  const remainingBytes =
    storageLimitBytes != null ? Math.max(storageLimitBytes - storageUsedBytes, 0) : null;
  const fileCount = usage?.storage.fileCount ?? 0;
  const subtitle = usage
    ? storageLimitBytes != null
      ? `${formatBytes(storageUsedBytes)} of ${formatBytes(storageLimitBytes)} used`
      : `${formatBytes(storageUsedBytes)} used`
    : undefined;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      {/* The delete confirmation has a field: it rises above the keyboard. */}
      <KeyboardFrame>
        <KeyboardScroll
          scrollRef={scrollRef}
          className="flex-1"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 80 }}
          onScrollBeginDrag={() => {
            focusPending.current = false;
          }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={palette.primary} />
          }
        >
          <ScreenHeader title="Storage" subtitle={subtitle} />

          {failed && (
            <View className="mx-5 mt-2 bg-card rounded-2xl">
              <LoadFailed what="your storage" onRetry={() => void refresh()} compact />
            </View>
          )}

          {/* What uses the space: one bar, a part per kind, against the plan's
              limit, and the same parts named underneath. Only for figures
              that arrived: 0 B of a default is not one. */}
          {usage ? (
            <View className="mx-5 mt-2 bg-card rounded-2xl border border-border/40 p-4">
              <UsageBar
                byType={breakdown.byType}
                usedBytes={storageUsedBytes}
                limitBytes={storageLimitBytes}
                fraction={storageFraction}
                palette={palette}
              />
              {breakdown.byType.length > 0 ? (
                <View className="flex-row flex-wrap mt-3" style={{ rowGap: 6 }}>
                  {KINDS.map(({ kind, label, color }) => {
                    const row = breakdown.byType.find((r) => r.kind === kind);
                    if (!row || row.bytes <= 0) return null;
                    return (
                      <View
                        key={kind}
                        className="flex-row items-center gap-1.5"
                        style={{ width: '50%' }}
                        accessible
                        accessibilityLabel={`${label}, ${formatBytes(row.bytes)}, ${row.files} ${row.files === 1 ? 'file' : 'files'}`}
                      >
                        <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: color(palette) }} />
                        <Text className="text-secondary-foreground text-meta">
                          {label} · {formatBytes(row.bytes)}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              ) : (
                <Text className="text-muted-foreground text-meta mt-3">
                  {breakdownData ? 'Nothing stored yet.' : breakdownFailed ? 'Couldn’t load the breakdown.' : 'Loading…'}
                </Text>
              )}
              <Text className="text-muted-foreground text-meta mt-3">
                {remainingBytes != null
                  ? `${formatBytes(remainingBytes)} left · ${fileCount} ${fileCount === 1 ? 'file' : 'files'}`
                  : `${fileCount} ${fileCount === 1 ? 'file' : 'files'}`}
              </Text>
              {/* Where the extra came from. Without this the ceiling silently
                  changes after claiming a reward, and a limit that moved for
                  no visible reason reads as a bug. */}
              {!!usage.bonus?.storageBytes && (
                <Text className="text-muted-foreground text-meta mt-1">
                  Includes {formatBytes(usage.bonus.storageBytes)} from rewards
                </Text>
              )}
            </View>
          ) : null}

          {/* Files are attached to albums, not workspaces, so this reports the
              level the data actually has. */}
          {albums.length > 0 || unfiled > 0 ? (
            <Group title="Biggest albums">
              {shownAlbums.map((row, i) => (
                <LinkRow
                  key={row.albumId}
                  icon={FolderIcon}
                  tint={palette.primary}
                  label={row.name ?? 'Album'}
                  value={formatBytes(row.bytes)}
                  first={i === 0}
                  onPress={() => router.push(`/albums/${row.albumId}`)}
                />
              ))}
              {albums.length > TOP_ALBUMS ? (
                <Pressable
                  onPress={() => setAllAlbums((on) => !on)}
                  accessibilityRole="button"
                  className="min-h-[48px] px-4 items-center justify-center border-t border-border/40 active:opacity-60"
                >
                  <Text className="text-primary text-body font-semibold">
                    {allAlbums ? 'Show fewer' : `Show all ${albums.length}`}
                  </Text>
                </Pressable>
              ) : null}
              {unfiled > 0 ? (
                <LinkRow
                  icon={InboxIcon}
                  tint={palette.mutedForeground}
                  label="Not in an album"
                  detail={`${unfiled} ${unfiled === 1 ? 'file' : 'files'} still counted`}
                  value="Review"
                  first={shownAlbums.length === 0}
                  onPress={() => router.push('/settings/storage/unfiled')}
                />
              ) : null}
            </Group>
          ) : breakdownData ? null : (
            <Group title="Biggest albums">
              <Text className="text-muted-foreground text-meta text-center py-5">
                {breakdownFailed ? 'Couldn’t load this.' : 'Loading…'}
              </Text>
            </Group>
          )}

          {usage?.downloads ? <ClientDownloads downloads={usage.downloads} /> : null}

          {/* Albums against what you sent in chats from your phone, and the
              chats using the most: each one opens what you sent there. */}
          {usage ? <ChatStorageSection usedBytes={storageUsedBytes} limitBytes={storageLimitBytes} /> : null}

          {/* Kept per phone, not on the account. */}
          <Group title="This phone">
            <LinkRow
              icon={isOffline ? CloudOffIcon : CloudIcon}
              tint={palette.info}
              label="Offline sync"
              detail="What works without a connection"
              value={isOffline ? 'Offline' : 'Online'}
              first
              onPress={() => router.push('/settings/offline')}
            />
            <LinkRow
              icon={ImageIcon}
              tint={palette.info}
              label="Media in chats"
              detail="Load photos, films and voice notes automatically"
              value={MEDIA_AUTO_LOAD_LABEL[mediaSetting]}
              onPress={() => setMediaOpen(true)}
            />
          </Group>

          <View onLayout={(event) => setCleanupY(event.nativeEvent.layout.y)}>
            <Group title="Plan and cleanup">
              {/* Was "Billing History", a screen of invented paid invoices. On a
                  phone that cannot sell a plan it is "Your plan" and compares
                  nothing: see useShowsPlans. */}
              <LinkRow
                icon={ZapIcon}
                tint={palette.accent}
                label={showsPlans ? 'Plans' : 'Your plan'}
                value={
                  usage
                    ? `${planWord(usage.plan)}${storageLimitBytes != null ? ` · ${formatBytes(storageLimitBytes)}` : ''}`
                    : undefined
                }
                first
                onPress={() => router.push('/settings/storage/plans')}
              />
              <DeleteAllRow fileCount={fileCount} usedBytes={storageUsedBytes} loaded={!!usage} />
            </Group>
          </View>
        </KeyboardScroll>
      </KeyboardFrame>
      <MediaAutoLoadSheet visible={mediaOpen} onClose={() => setMediaOpen(false)} />
    </SafeAreaView>
  );
}

/** The parts of the bar: each kind's share of the limit (or of what is used, with no limit). */
function UsageBar({
  byType,
  usedBytes,
  limitBytes,
  fraction,
  palette,
}: {
  byType: { kind: string; bytes: number }[];
  usedBytes: number;
  limitBytes: number | null;
  fraction: number;
  palette: Palette;
}) {
  const scale = limitBytes && limitBytes > 0 ? limitBytes : Math.max(usedBytes, 1);
  const pct = (bytes: number) => `${Math.min(100, (bytes / scale) * 100)}%` as const;
  const known = byType.length > 0;
  return (
    <View
      className="h-2.5 rounded-full bg-muted overflow-hidden flex-row"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Storage used"
      accessibilityValue={limitBytes != null ? { min: 0, max: 100, now: Math.round(fraction * 100) } : undefined}
    >
      {known ? (
        KINDS.map(({ kind, color }) => {
          const bytes = byType.find((r) => r.kind === kind)?.bytes ?? 0;
          return bytes > 0 ? (
            <View key={kind} style={{ width: pct(bytes), backgroundColor: color(palette) }} />
          ) : null;
        })
      ) : (
        <View style={{ width: pct(usedBytes), backgroundColor: palette.primary }} />
      )}
    </View>
  );
}

/** A quiet caps title and a card of rows. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="px-5 mt-6">
      <Text
        accessibilityRole="header"
        className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1"
      >
        {title}
      </Text>
      <View className="bg-card rounded-2xl border border-border/40 overflow-hidden">{children}</View>
    </View>
  );
}

/** One row of a Group: a tinted icon, a name, a value, the way in. */
function LinkRow({
  icon: Icon,
  tint,
  label,
  detail,
  value,
  first = false,
  onPress,
}: {
  icon: LucideIcon;
  tint: string;
  label: string;
  detail?: string;
  value?: string;
  first?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[label, value].filter(Boolean).join(', ')}
      accessibilityHint={detail}
      className={`min-h-[56px] flex-row items-center gap-3 px-4 py-2.5 active:opacity-60 ${first ? '' : 'border-t border-border/40'}`}
    >
      <View className="w-8 h-8 rounded-[10px] items-center justify-center" style={{ backgroundColor: `${tint}1A` }}>
        <Icon size={16} color={tint} />
      </View>
      <View className="flex-1 min-w-0">
        <Text
          className="text-foreground text-body font-semibold"
          numberOfLines={1}
        >
          {label}
        </Text>
        {detail ? (
          <Text className="text-muted-foreground text-meta mt-0.5" numberOfLines={2}>
            {detail}
          </Text>
        ) : null}
      </View>
      {value ? (
        <Text className="text-muted-foreground text-meta text-right" numberOfLines={2} style={{ maxWidth: '38%' }}>
          {value}
        </Text>
      ) : null}
      <ChevronRightIcon size={16} className="text-muted-foreground" />
    </Pressable>
  );
}

/**
 * Deleting everything: the last row, and behind it the confirmation Sync &
 * storage had — what it does, then DELETE typed before it runs.
 */
function DeleteAllRow({ fileCount, usedBytes, loaded }: { fileCount: number; usedBytes: number; loaded: boolean }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const placeholder = usePlaceholderColor();
  const reveal = useKeyboardReveal();
  const wipe = useWipeStorage();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const hasFiles = fileCount > 0;
  const ready = typed.trim() === CONFIRM_WORD && !wipe.isPending;

  const close = () => {
    setOpen(false);
    setTyped('');
  };

  const run = () => {
    if (!ready) return;
    wipe.mutate(undefined, {
      onSuccess: (result) => {
        close();
        // Says what actually happened. A partial failure leaves objects in the
        // bucket, and "all deleted" would be untrue.
        const deleted = `${result.deleted} ${result.deleted === 1 ? 'file' : 'files'}`;
        if (result.failed > 0) {
          toast({
            text: `Deleted ${deleted}. ${result.failed} couldn’t be deleted and still count. Try again.`,
            icon: 'failed',
          });
        } else {
          toast(`Deleted ${deleted}, freeing ${formatBytes(result.freedBytes)}`);
        }
      },
      onError: (err) => toastError('Couldn’t delete your cloud media', err),
    });
  };

  return (
    <>
      <Pressable
        onPress={() => (open ? close() : setOpen(true))}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityHint="Asks you to confirm first"
        className="min-h-[56px] flex-row items-center gap-3 px-4 py-2.5 border-t border-border/40 active:opacity-60"
      >
        <View
          className="w-8 h-8 rounded-[10px] items-center justify-center"
          style={{ backgroundColor: `${palette.destructive}1A` }}
        >
          <Trash2Icon size={16} color={palette.destructive} />
        </View>
        <Text className="flex-1 text-destructive text-body font-semibold">Delete all cloud media</Text>
        <ChevronRightIcon
          size={16}
          color={palette.mutedForeground}
          style={{ transform: [{ rotate: open ? '90deg' : '0deg' }] }}
        />
      </Pressable>

      {open ? (
        <View className="px-4 pb-4">
          <Text className="text-destructive text-meta leading-[18px]">
            Permanently deletes every photo, film and audio file you have stored, across all workspaces and albums.
            Your albums and workspaces stay, but they will be empty. This can’t be undone.
          </Text>
          {!hasFiles ? (
            <Text className="text-muted-foreground text-meta mt-3">
              {loaded ? 'Nothing to delete.' : 'Your storage hasn’t loaded yet.'}
            </Text>
          ) : (
            <>
              <Text className="text-destructive text-meta font-semibold mt-3 mb-2">
                Type {CONFIRM_WORD} to delete {fileCount} {fileCount === 1 ? 'file' : 'files'} ({formatBytes(usedBytes)})
              </Text>
              <TextInput
                value={typed}
                onChangeText={setTyped}
                onFocus={reveal.onFocus}
                placeholder={CONFIRM_WORD}
                placeholderTextColor={placeholder}
                autoCapitalize="characters"
                autoCorrect={false}
                editable={!wipe.isPending}
                accessibilityLabel={`Type ${CONFIRM_WORD} to confirm`}
                className="min-h-12 bg-background border border-input rounded-xl px-4 text-foreground text-control"
              />
              <View className="flex-row gap-2 mt-3">
                <Pressable
                  onPress={close}
                  disabled={wipe.isPending}
                  accessibilityRole="button"
                  className="flex-1 min-h-12 bg-secondary rounded-xl items-center justify-center active:opacity-60"
                >
                  <Text className="text-foreground text-body font-semibold">Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={run}
                  disabled={!ready}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !ready, busy: wipe.isPending }}
                  className={`flex-1 min-h-12 rounded-xl items-center justify-center flex-row gap-2 ${
                    ready ? 'bg-destructive-solid active:opacity-60' : wipe.isPending ? 'bg-destructive-solid' : 'bg-muted'
                  }`}
                >
                  {wipe.isPending ? <ActivityIndicator size="small" color={palette.destructiveForeground} /> : null}
                  <Text
                    className={`text-body font-bold ${ready || wipe.isPending ? 'text-destructive-foreground' : 'text-muted-foreground'}`}
                  >
                    {wipe.isPending ? 'Deleting…' : 'Delete everything'}
                  </Text>
                </Pressable>
              </View>
            </>
          )}
        </View>
      ) : null}
    </>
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
    <View className="mx-5 mt-6 bg-card rounded-2xl border border-border/40 p-4">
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
