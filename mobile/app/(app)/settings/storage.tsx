import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import {
  CloudIcon,
  CloudOffIcon,
  DownloadIcon,
  FolderIcon,
  ImageIcon,
  InboxIcon,
  Trash2Icon,
  ZapIcon,
} from 'lucide-react-native';
import { downloadsPaused, MEDIA_AUTO_LOAD_LABEL, type UsageSummary } from '@/src/api';
import {
  useOffline,
  useStorageBreakdown,
  useUnassignedFiles,
  useUsage,
  useWipeStorage,
  useTheme,
} from '@/src/hooks';
import { useMediaAutoLoad } from '@/src/hooks/useConnectionQuality';
import { announce } from '@/src/lib/announce';
import { useShowsPlans } from '@/src/lib/apple-purchases';
import { shortDate } from '@/src/lib/dates';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { sayErrorLine } from '@/src/lib/say-error';
import { toast } from '@/src/lib/toast';
import { plural } from '@/src/lib/workspaces';
import { Button, TextButton } from '@/components/Button';
import { DialogCard, DialogError } from '@/components/DialogCard';
import { FormCard, FormField, FormInput } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { Skeleton } from '@/components/Skeleton';
import { ChatStorageSection, RowsLoading } from '@/components/chat/files/ChatStorageSection';
import { MediaAutoLoadSheet } from '@/components/chat/MediaAutoLoadSheet';
import { CHART_COLORS, PALETTES, type Palette } from '@/theme';
import { sizeText } from '@/src/lib/size-text';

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
  const pageBottom = usePageBottom();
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
  const usageLost = usageFailed && !usage;
  const breakdownLost = breakdownFailed && !breakdownData;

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
      ? `${sizeText(storageUsedBytes)} of ${sizeText(storageLimitBytes)} used`
      : `${sizeText(storageUsedBytes)} used`
    : undefined;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader title="Storage" subtitle={subtitle} />
      <ScrollView
        ref={scrollRef}
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: 8, paddingBottom: pageBottom, gap: SECTION_GAP }}
        onScrollBeginDrag={() => {
          focusPending.current = false;
        }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={palette.primary} />
        }
      >
        {/* What uses the space: one bar, a part per kind, against the plan's
            limit, and the same parts named underneath. Only for figures
            that arrived: 0 B of a default is not one. */}
        <FormCard>
          {usage ? (
            <View className="p-4 gap-3">
              <UsageBar
                byType={breakdown.byType}
                usedBytes={storageUsedBytes}
                limitBytes={storageLimitBytes}
                fraction={storageFraction}
                palette={palette}
              />
              {breakdown.byType.length > 0 ? (
                <View className="flex-row flex-wrap" style={{ rowGap: 6 }}>
                  {KINDS.map(({ kind, label, color }) => {
                    const row = breakdown.byType.find((r) => r.kind === kind);
                    if (!row || row.bytes <= 0) return null;
                    return (
                      <View
                        key={kind}
                        className="flex-row items-center gap-2"
                        style={{ width: '50%' }}
                        accessible
                        accessibilityLabel={`${label}, ${sizeText(row.bytes)}, ${plural(row.files, 'file')}`}
                      >
                        <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: color(palette) }} />
                        <Text className="text-secondary-foreground text-meta">
                          {label} · {sizeText(row.bytes)}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              ) : breakdownData || breakdownLost ? (
                <Text className="text-muted-foreground text-meta">
                  {breakdownData ? 'Nothing stored yet.' : 'Couldn’t load the breakdown.'}
                </Text>
              ) : (
                <Skeleton style={{ width: '58%', height: 14 }} />
              )}
              <View>
                <Text className="text-muted-foreground text-meta">
                  {remainingBytes != null
                    ? `${sizeText(remainingBytes)} left · ${plural(fileCount, 'file')}`
                    : plural(fileCount, 'file')}
                </Text>
                {/* Where the extra came from. Without this the ceiling silently
                    changes after claiming a reward, and a limit that moved for
                    no visible reason reads as a bug. */}
                {!!usage.bonus?.storageBytes && (
                  <Text className="text-muted-foreground text-meta">
                    Includes {sizeText(usage.bonus.storageBytes)} from rewards
                  </Text>
                )}
              </View>
            </View>
          ) : usageLost ? (
            <LoadFailed what="your storage" onRetry={() => void refresh()} compact />
          ) : (
            <RowsLoading />
          )}
        </FormCard>

        {/* Files are attached to albums, not workspaces, so this reports the
            level the data actually has. */}
        {albums.length > 0 || unfiled > 0 ? (
          <Group title="Biggest albums">
            {shownAlbums.map((row, i) => (
              <ListRow
                key={row.albumId}
                icon={FolderIcon}
                title={row.name ?? 'Album'}
                value={sizeText(row.bytes)}
                first={i === 0}
                onPress={() => router.push(`/albums/${row.albumId}`)}
              />
            ))}
            {albums.length > TOP_ALBUMS ? (
              <View className="border-t border-border/40 px-4 py-1">
                <TextButton
                  label={allAlbums ? 'Show fewer' : `Show all ${albums.length.toLocaleString()}`}
                  onPress={() => setAllAlbums((on) => !on)}
                />
              </View>
            ) : null}
            {unfiled > 0 ? (
              <ListRow
                icon={InboxIcon}
                title="Not in an album"
                note={`${plural(unfiled, 'file')} still counted`}
                value="Review"
                first={shownAlbums.length === 0}
                onPress={() => router.push('/settings/storage/unfiled')}
                accessibilityLabel="Not in an album, Review"
                accessibilityHint={`${plural(unfiled, 'file')} still counted`}
              />
            ) : null}
          </Group>
        ) : breakdownData || (usageLost && breakdownLost) ? null : (
          // With neither there, the card above says so once, and its Try again
          // asks for both.
          <Group title="Biggest albums">
            {breakdownLost ? (
              <LoadFailed what="your biggest albums" onRetry={() => void refetchBreakdown()} inline />
            ) : (
              <RowsLoading />
            )}
          </Group>
        )}

        {usage?.downloads ? <ClientDownloads downloads={usage.downloads} /> : null}

        {/* Albums against what you sent in chats from your phone, and the
            chats using the most: each one opens what you sent there. */}
        {usage ? <ChatStorageSection usedBytes={storageUsedBytes} limitBytes={storageLimitBytes} /> : null}

        {/* Kept per phone, not on the account. */}
        <Group title="This phone">
          <ListRow
            icon={isOffline ? CloudOffIcon : CloudIcon}
            title="Offline sync"
            note="What works without a connection"
            value={isOffline ? 'Offline' : 'Online'}
            first
            onPress={() => router.push('/settings/offline')}
            accessibilityLabel={`Offline sync, ${isOffline ? 'Offline' : 'Online'}`}
            accessibilityHint="What works without a connection"
          />
          <ListRow
            icon={ImageIcon}
            title="Media in chats"
            // Under the name: beside it, "On Wi-Fi and fast data" cut the name short.
            note={`Loads by itself · ${MEDIA_AUTO_LOAD_LABEL[mediaSetting]}`}
            onPress={() => setMediaOpen(true)}
            accessibilityLabel={`Media in chats, ${MEDIA_AUTO_LOAD_LABEL[mediaSetting]}`}
            accessibilityHint="Whether photos, films and voice notes load by themselves"
          />
        </Group>

        <View onLayout={(event) => setCleanupY(event.nativeEvent.layout.y)}>
          <Group title="Plan and cleanup">
            {/* Was "Billing History", a screen of invented paid invoices. On a
                phone that cannot sell a plan it is "Your plan" and compares
                nothing: see useShowsPlans. */}
            <ListRow
              icon={ZapIcon}
              title={showsPlans ? 'Plans' : 'Your plan'}
              value={
                usage
                  ? `${planWord(usage.plan)}${storageLimitBytes != null ? ` · ${sizeText(storageLimitBytes)}` : ''}`
                  : undefined
              }
              first
              onPress={() => router.push('/settings/storage/plans')}
            />
            <DeleteAllRow fileCount={fileCount} usedBytes={storageUsedBytes} loaded={!!usage} />
          </Group>
        </View>
      </ScrollView>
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
      className="h-2 rounded-full bg-muted overflow-hidden flex-row"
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

/** A part of the page: its name, and a card of rows. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <SectionHeading>{title}</SectionHeading>
      <FormCard>{children}</FormCard>
    </View>
  );
}

/**
 * Deleting everything: the last row, and behind it the confirmation Sync &
 * storage had — what it does, then DELETE typed before it runs.
 *
 * A DialogCard of its own rather than useConfirm: that one has nowhere to
 * type, and this button must stay off until the word is there.
 */
function DeleteAllRow({ fileCount, usedBytes, loaded }: { fileCount: number; usedBytes: number; loaded: boolean }) {
  const wipe = useWipeStorage();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const hasFiles = fileCount > 0;
  const ready = typed.trim() === CONFIRM_WORD && !wipe.isPending;

  const close = () => {
    setOpen(false);
    setTyped('');
    setError(null);
  };

  const cancel = () => {
    if (!wipe.isPending) close();
  };

  const run = () => {
    if (!ready) return;
    setError(null);
    wipe.mutate(undefined, {
      onSuccess: (result) => {
        close();
        // Says what actually happened. A partial failure leaves objects in the
        // bucket, and "all deleted" would be untrue.
        const deleted = plural(result.deleted, 'file');
        if (result.failed > 0) {
          toast({
            text: `Deleted ${deleted}. ${result.failed.toLocaleString()} couldn’t be deleted and still count. Try again.`,
            icon: 'failed',
          });
        } else {
          toast(`Deleted ${deleted}, freeing ${sizeText(result.freedBytes)}`);
        }
      },
      onError: (err) => {
        const line = sayErrorLine(err, 'Couldn’t delete your cloud media');
        setError(line);
        announce(line);
      },
    });
  };

  return (
    <>
      <ListRow
        danger
        icon={Trash2Icon}
        title="Delete all cloud media"
        arrow={false}
        onPress={() => setOpen(true)}
        accessibilityHint="Asks you to confirm first"
      />

      <DialogCard
        visible={open}
        title="Delete all cloud media?"
        message="Permanently deletes every photo, film and audio file you have stored, across all workspaces and albums. Your albums and workspaces stay, but they will be empty. This can’t be undone."
        onClose={cancel}
        buttons={
          hasFiles ? (
            <>
              <Button tone="quiet" label="Cancel" onPress={cancel} disabled={wipe.isPending} className="flex-1" />
              {/* Twice the room: its words are longer than half a small phone. */}
              <Button
                tone="danger"
                label="Delete everything"
                busy={wipe.isPending && 'Deleting…'}
                disabled={!ready}
                onPress={run}
                className="flex-[2]"
              />
            </>
          ) : (
            <Button tone="quiet" label="Close" onPress={cancel} className="flex-1" />
          )
        }
      >
        {hasFiles ? (
          <View className="gap-3">
            <FormField label={`Type ${CONFIRM_WORD} to delete ${plural(fileCount, 'file')} (${sizeText(usedBytes)})`}>
              <FormInput
                value={typed}
                onChangeText={setTyped}
                placeholder={CONFIRM_WORD}
                autoCapitalize="characters"
                autoCorrect={false}
                editable={!wipe.isPending}
              />
            </FormField>
            {error ? <DialogError>{error}</DialogError> : null}
          </View>
        ) : (
          <Text className="text-foreground text-body">
            {loaded ? 'Nothing to delete.' : 'Your storage hasn’t loaded yet.'}
          </Text>
        )}
      </DialogCard>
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
  // The reset is midnight UTC on the 1st. Its UTC day alone is read, so it is
  // the 1st everywhere rather than the 31st west of Greenwich.
  const reset = shortDate(resetsAt.slice(0, 10));

  return (
    <FormCard>
      <View className="p-4 gap-3">
        <View className="flex-row items-center gap-3">
          <DownloadIcon size={20} color={paused ? palette.destructive : palette.secondaryForeground} />
          <View className="flex-1 min-w-0">
            <Text className="text-foreground text-body font-semibold">Client downloads</Text>
            <Text className={`text-meta ${paused ? 'text-destructive font-semibold' : 'text-muted-foreground'}`}>
              {paused ? `Paused until ${reset}` : `Resets ${reset}`}
            </Text>
          </View>
          <Text className="text-foreground text-body font-semibold">
            {sizeText(usedBytes)}
            {limitBytes != null && (
              <Text className="text-muted-foreground text-meta font-normal"> of {sizeText(limitBytes)}</Text>
            )}
          </Text>
        </View>
        {limitBytes != null && (
          <View className="h-2 bg-muted rounded-full overflow-hidden">
            <View
              className="h-full rounded-full"
              style={{ width: `${pct}%`, backgroundColor: pct >= 80 ? palette.destructive : palette.primary }}
            />
          </View>
        )}
        <Text className="text-muted-foreground text-meta">
          {paused
            ? 'Your galleries still open, and downloads already under way finish. New downloads from your client links start again when the month resets.'
            : 'Each file counts once a month, however many times your clients download it. At the limit, new downloads pause until it resets.'}
        </Text>
        {!!extraBytes && (
          <Text className="text-muted-foreground text-meta">
            Includes {sizeText(extraBytes)} extra from Virgo for this month.
          </Text>
        )}
      </View>
    </FormCard>
  );
}
