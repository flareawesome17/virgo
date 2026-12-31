import { useCallback, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  RefreshControl,
  type ListRenderItem,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import {
  GlobeIcon,
  KeyRoundIcon,
  LaptopIcon,
  LogOutIcon,
  MonitorSmartphoneIcon,
  SmartphoneIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { useSessions, useSignOutOtherSessions, useSignOutSession, useTheme } from '@/src/hooks';
import { type DeviceSession } from '@/src/api';
import { Button, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { EmptyState } from '@/components/EmptyState';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { ScreenHeader } from '@/components/ScreenHeader';
import { CardListSkeleton } from '@/components/Skeleton';
import { shortDate } from '@/src/lib/dates';
import { INK_ROOM } from '@/src/lib/ink-room';
import { PAGE_MARGIN, usePageBottom } from '@/src/lib/layout';
import { PALETTES } from '@/theme';

function iconFor(session: DeviceSession): LucideIcon {
  if (session.client === 'ios' || session.client === 'android') return SmartphoneIcon;
  if (session.client === 'desktop') return LaptopIcon;
  return GlobeIcon;
}

/**
 * "Active now" for anything used in the last quarter hour — a session in use
 * refreshes every 15 minutes, so that is as fine as the server can tell.
 */
function lastActive(iso: string, now = Date.now()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const minutes = (now - then) / 60_000;
  if (minutes < 16) return 'Active now';
  if (minutes < 60) return `Active ${Math.round(minutes)}m ago`;
  const hours = minutes / 60;
  if (hours < 24) return `Active ${Math.round(hours)}h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'Active yesterday' : `Active ${days} days ago`;
}

/**
 * Every device signed in to your account, and a Sign out for each.
 *
 * Before this the only way to end a session you did not recognise was to
 * change your password, which ends all of them — and nothing showed you there
 * was one to end. On 2026-10-25 a stranger's iPhone was signed in to an
 * account for three hours, after deleting a workspace in the first two
 * minutes.
 */
export default function DevicesScreen() {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { sessions, isLoading, loadFailed, refetch } = useSessions();
  const signOut = useSignOutSession();
  const signOutOthers = useSignOutOtherSessions();
  const bottom = usePageBottom();
  const [refreshing, setRefreshing] = useState(false);

  const others = sessions.filter((s) => !s.current);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const { ask, element: confirmElement } = useConfirm();
  const confirmSignOut = useCallback(
    (session: DeviceSession) =>
      ask({
        title: `Sign out ${session.device}?`,
        message: `${session.app} will need your password to get back in. If you don't recognise it, change your password too.`,
        confirmLabel: 'Sign out',
        busyLabel: 'Signing out…',
        onConfirm: () => signOut.mutateAsync(session.id),
      }),
    [ask, signOut],
  );

  const confirmSignOutOthers = () =>
    ask({
      title: 'Sign out every other device?',
      message: 'Everything but this phone will need your password to get back in.',
      confirmLabel: 'Sign out all',
      busyLabel: 'Signing out…',
      onConfirm: () => signOutOthers.mutateAsync(),
    });

  const keyExtractor = useCallback((session: DeviceSession) => session.id, []);

  const renderItem = useCallback<ListRenderItem<DeviceSession>>(
    ({ item, index }) => (
      // One card, drawn a row at a time.
      <View
        className={`bg-card border-border/40 border-x overflow-hidden ${index === 0 ? 'border-t rounded-t-[20px]' : ''} ${
          index === sessions.length - 1 ? 'border-b rounded-b-[20px]' : ''
        }`}
      >
        <ListRow
          first={index === 0}
          icon={iconFor(item)}
          title={item.device}
          lines={2}
          // A line each: sharing one, the day it signed in was cut off, and
          // that is what says whether a device is yours.
          note={[
            item.app,
            item.current ? null : lastActive(item.lastActiveAt),
            `Signed in ${shortDate(item.signedInAt)}`,
          ]
            .filter(Boolean)
            .join('\n')}
          trailing={
            item.current ? (
              <View className="bg-muted rounded-full px-2 py-0.5">
                <Text className="text-secondary-foreground text-eyebrow font-bold">This device{INK_ROOM}</Text>
              </View>
            ) : (
              <Button
                size="sm"
                tone="quiet"
                label="Sign out"
                accessibilityLabel={`Sign out ${item.device}, ${item.app}`}
                onPress={() => confirmSignOut(item)}
              />
            )
          }
        />
      </View>
    ),
    [confirmSignOut, sessions.length],
  );

  const intro = (
    <Text className="text-muted-foreground text-meta mb-4">
      {"Everywhere your account is signed in. We email you whenever a new device signs in. If you don't recognise one, sign it out and change your password."}
    </Text>
  );

  const footer = (
    <View className="mt-5 gap-5">
      <FormCard>
        <ListRow
          first
          icon={KeyRoundIcon}
          title="Change password"
          // The server hands this phone a fresh session (sessionAfterPasswordChange):
          // "this one included" was wrong, and scared people off it (board 337).
          note="Changing your password signs out every other device. This phone stays signed in. It’s the way to lock out someone who knows it."
          onPress={() => router.push('/settings/password')}
        />
      </FormCard>
      {others.length > 0 ? (
        <TextButton
          tone="danger"
          icon={LogOutIcon}
          label="Sign out all other devices"
          busy={signOutOthers.isPending && 'Signing out…'}
          onPress={confirmSignOutOthers}
        />
      ) : null}
    </View>
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader title="Devices" />

      {isLoading && sessions.length === 0 ? (
        <CardListSkeleton />
      ) : loadFailed && sessions.length === 0 ? (
        <LoadFailed what="your devices" onRetry={() => refetch()} />
      ) : (
        <FlatList
          data={sessions}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          ListHeaderComponent={intro}
          ListFooterComponent={footer}
          contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: 12, paddingBottom: bottom }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
          }
          ListEmptyComponent={
            <EmptyState
              icon={MonitorSmartphoneIcon}
              title="Nothing to show yet"
              body="Pull down in a minute to see the devices signed in to your account."
            />
          }
        />
      )}
      {confirmElement}
    </SafeAreaView>
  );
}
