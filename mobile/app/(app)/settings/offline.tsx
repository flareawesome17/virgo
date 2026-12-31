import { View, Text, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useState } from 'react';
import { useMutationState, useQueryClient } from '@tanstack/react-query';
import {
  CheckIcon,
  CloudUploadIcon,
  HardDriveIcon,
  RefreshCwIcon,
  WifiIcon,
  WifiOffIcon,
  XIcon,
} from 'lucide-react-native';
import { useOffline, useTheme } from '@/src/hooks';
import { Button } from '@/components/Button';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { agoLabel } from '@/src/lib/dates';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { useMoneyOutbox } from '@/src/lib/money-outbox';
import { useOutboxWaiting } from '@/src/lib/outbox';
import { toast } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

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
    works: true,
    detail: 'Kept on this phone and sent when you are back online',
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

/** "1 message", "3 messages"; nothing for none. */
function count(n: number, one: string, many: string): string | null {
  return n > 0 ? `${n} ${n === 1 ? one : many}` : null;
}

/**
 * What this phone still holds for the server, and of what kind. The same three
 * counts Settings adds up for its "3 waiting", which used to open a screen
 * that said nothing about them.
 */
function useWaiting(): { total: number; what: string } {
  const messages = useOutboxWaiting();
  const money = useMoneyOutbox().filter((e) => !e.error).length;
  const edits = useMutationState({ filters: { predicate: (m) => m.state.isPaused } }).length;
  const kinds = [
    count(messages, 'message', 'messages'),
    count(money, 'money entry', 'money entries'),
    // On its own, "2 other changes" would ask: other than what?
    count(edits, messages + money > 0 ? 'other change' : 'edit', messages + money > 0 ? 'other changes' : 'edits'),
  ].filter((kind): kind is string => !!kind);
  return {
    total: messages + money + edits,
    what: kinds.length > 1 ? `${kinds.slice(0, -1).join(', ')} and ${kinds[kinds.length - 1]}` : (kinds[0] ?? ''),
  };
}

export default function OfflineSyncScreen() {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { isOffline, lastSyncTime } = useOffline();
  const waiting = useWaiting();
  const queryClient = useQueryClient();
  const bottom = usePageBottom();
  const [syncing, setSyncing] = useState(false);

  /** Refetches everything currently cached, so the whole app catches up at once. */
  const syncNow = async () => {
    if (isOffline) {
      toast({ text: 'No connection. Reconnect and try again.', icon: 'offline' });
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

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader title="Offline sync" subtitle="What works without a connection" />
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: 12,
          paddingBottom: bottom,
          gap: SECTION_GAP,
        }}
      >
        <FormCard>
          <ListRow
            first
            lead={
              isOffline ? (
                <WifiOffIcon size={20} color={palette.destructive} />
              ) : (
                <WifiIcon size={20} color={palette.success} />
              )
            }
            title={isOffline ? 'Offline' : 'Online'}
            note={`Last synced ${lastSyncTime ? agoLabel(lastSyncTime) : 'not yet this session'}`}
          />
          {waiting.total > 0 ? (
            <ListRow
              icon={CloudUploadIcon}
              title={`${waiting.total} ${waiting.total === 1 ? 'change' : 'changes'} waiting to send`}
              note={waiting.what}
            />
          ) : null}
          <View className="p-4 border-t border-border/40">
            <Button
              icon={RefreshCwIcon}
              label="Sync now"
              busy={syncing && 'Syncing…'}
              disabled={isOffline}
              onPress={() => void syncNow()}
            />
          </View>
        </FormCard>

        <View className="gap-2">
          <SectionHeading>Without a connection</SectionHeading>
          <FormCard>
            {CAPABILITIES.map((c, i) => (
              <ListRow
                key={c.label}
                first={i === 0}
                lead={
                  c.works ? (
                    <CheckIcon size={20} color={palette.success} />
                  ) : (
                    <XIcon size={20} color={palette.destructive} />
                  )
                }
                title={c.label}
                lines={2}
                note={c.detail}
                // The tick and the cross are the whole answer, and neither is read out.
                accessibilityLabel={`${c.label}, ${c.works ? 'works' : 'needs a connection'}. ${c.detail}`}
              />
            ))}
          </FormCard>
        </View>

        <FormCard>
          <ListRow
            first
            icon={HardDriveIcon}
            title="Storage"
            note="What is stored in the cloud, and how to wipe it"
            onPress={() => router.push('/settings/storage')}
          />
        </FormCard>

        <Text className="text-muted-foreground text-meta">
          Cached data is kept on this device so the app opens with your work
          already on screen. Signing out clears it.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}
