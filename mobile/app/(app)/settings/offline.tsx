import { View, Text, ScrollView, Pressable, Alert, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  WifiIcon,
  WifiOffIcon,
  RefreshCwIcon,
  CheckIcon,
  XIcon,
  ChevronRightIcon,
  HardDriveIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useOffline, useTheme } from '@/src/hooks';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PALETTES } from '@/theme';

for (const Icon of [
  WifiIcon, WifiOffIcon, RefreshCwIcon, CheckIcon, XIcon,
  ChevronRightIcon, HardDriveIcon,
]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * What actually survives a lost connection.
 *
 * Listed rather than promised in the abstract: the app persists its query
 * cache to device storage, so reads work offline and writes do not. Saying so
 * plainly is more useful than a switch, and it is the honest version of the
 * "Soon" badge this row used to carry.
 */
const CAPABILITIES: { label: string; works: boolean; detail: string }[] = [
  {
    label: 'Browse workspaces and albums',
    works: true,
    detail: 'Anything loaded before you went offline, including after a restart',
  },
  {
    label: 'Read your schedule and reminders',
    works: true,
    detail: 'Alarms are scheduled on the device and fire with no network at all',
  },
  {
    label: 'Read chat history',
    works: true,
    detail: 'Conversations you had already opened',
  },
  {
    label: 'Upload photos, video and audio',
    works: false,
    detail: 'Uploads go straight to cloud storage and need a connection',
  },
  {
    label: 'Send messages',
    works: false,
    detail: 'Kept in the thread and marked unsent, so you can retry rather than retype',
  },
  {
    label: 'Log income and expenses',
    works: true,
    detail: 'Kept on this phone and saved to your account when you are back online. Receipts need a connection',
  },
  {
    label: 'Create or edit anything else',
    works: false,
    detail: 'Albums, events and invitations are written on the server',
  },
];

function whenLabel(at: Date | null): string {
  if (!at) return 'not yet this session';
  const mins = Math.floor((Date.now() - at.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  return at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export default function OfflineSyncScreen() {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { isOffline, lastSyncTime } = useOffline();
  const queryClient = useQueryClient();
  const [syncing, setSyncing] = useState(false);

  /** Refetches everything currently cached, so the whole app catches up at once. */
  const syncNow = async () => {
    if (isOffline) {
      Alert.alert('No connection', 'Reconnect and try again.');
      return;
    }
    setSyncing(true);
    try {
      await queryClient.refetchQueries({ type: 'active' });
      await queryClient.invalidateQueries();
    } finally {
      setSyncing(false);
    }
  };

  const border = palette.muted;
  const cardShadow = {
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  } as const;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 60 }}
      >
        <ScreenHeader title="Offline sync" subtitle="What works without a connection" />

        {/* Status */}
        <View className="px-5 mt-5">
          <View className="bg-card rounded-2xl p-4" style={cardShadow}>
            <View className="flex-row items-center gap-3">
              <View
                className="w-11 h-11 rounded-2xl items-center justify-center"
                style={{ backgroundColor: isOffline ? `${palette.destructive}18` : `${palette.success}18` }}
              >
                {isOffline ? (
                  <WifiOffIcon size={19} color={palette.destructive} />
                ) : (
                  <WifiIcon size={19} color={palette.success} />
                )}
              </View>
              <View className="flex-1">
                <Text className="text-foreground text-control font-bold">
                  {isOffline ? 'Offline' : 'Online'}
                </Text>
                <Text className="text-muted-foreground text-meta mt-0.5">
                  Last synced {whenLabel(lastSyncTime)}
                </Text>
              </View>
            </View>

            <Pressable
              onPress={() => void syncNow()}
              disabled={syncing || isOffline}
              accessibilityRole="button"
              accessibilityState={{ disabled: syncing || isOffline, busy: syncing }}
              className={`mt-4 rounded-xl py-3 flex-row items-center justify-center gap-2 active:scale-[0.97] ${
                isOffline ? 'bg-muted' : 'bg-action'
              }`}
            >
              {syncing ? (
                <ActivityIndicator size="small" color={palette.actionForeground} />
              ) : (
                <RefreshCwIcon
                  size={15}
                  color={isOffline ? palette.mutedForeground : palette.actionForeground}
                />
              )}
              <Text
                className={`text-meta font-bold ${isOffline ? 'text-muted-foreground' : 'text-action-foreground'}`}
              >
                {syncing ? 'Syncing…' : 'Sync now'}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* What works */}
        <View className="px-5 mt-6">
          <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
            Without a connection
          </Text>
          <View className="bg-card rounded-2xl overflow-hidden" style={cardShadow}>
            {CAPABILITIES.map((c, i) => (
              <View
                key={c.label}
                className="px-4 py-3 flex-row items-start gap-3"
                style={i < CAPABILITIES.length - 1 ? { borderBottomWidth: 1, borderBottomColor: border } : undefined}
              >
                <View
                  className="w-5 h-5 rounded-full items-center justify-center mt-0.5"
                  style={{ backgroundColor: c.works ? `${palette.success}18` : `${palette.destructive}18` }}
                >
                  {c.works ? (
                    <CheckIcon size={12} color={palette.success} />
                  ) : (
                    <XIcon size={12} color={palette.destructive} />
                  )}
                </View>
                <View className="flex-1">
                  <Text className="text-foreground text-body font-semibold">{c.label}</Text>
                  <Text className="text-muted-foreground text-meta mt-0.5 leading-4">
                    {c.detail}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </View>

        <View className="px-5 mt-6">
          <Pressable
            onPress={() => router.push('/settings/sync')}
            accessibilityRole="button"
            className="bg-card rounded-2xl px-4 py-3.5 flex-row items-center gap-3 active:opacity-60"
            style={cardShadow}
          >
            <View style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: `${palette.warning}14`, alignItems: 'center', justifyContent: 'center' }}>
              <HardDriveIcon size={15} color={palette.warning} />
            </View>
            <View className="flex-1">
              <Text className="text-foreground text-body font-semibold">Sync &amp; Storage</Text>
              <Text className="text-muted-foreground text-meta mt-0.5">
                What is stored in the cloud, and how to wipe it
              </Text>
            </View>
            <ChevronRightIcon size={14} className="text-muted-foreground" />
          </Pressable>
        </View>

        <Text className="text-muted-foreground text-meta px-6 mt-5 leading-5">
          Cached data is kept on this device so the app opens with your work
          already on screen. Signing out clears it.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}
