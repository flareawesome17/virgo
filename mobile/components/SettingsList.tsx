import { useState } from 'react';
import { View, Linking } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import * as StoreReview from 'expo-store-review';
import {
  BellIcon,
  CloudIcon,
  FileTextIcon,
  GiftIcon,
  GlobeIcon,
  HardDriveIcon,
  HelpCircleIcon,
  ImageIcon,
  InfoIcon,
  LifeBuoyIcon,
  LockIcon,
  LogOutIcon,
  MonitorSmartphoneIcon,
  PaletteIcon,
  ShieldIcon,
  StarIcon,
  Trash2Icon,
  UserCogIcon,
  UserXIcon,
  type LucideIcon,
} from 'lucide-react-native';
import {
  useAuth,
  useOffline,
  useProfileSettings,
  usePromoOffers,
  useTheme,
  useUsage,
} from '@/src/hooks';
import { MEDIA_AUTO_LOAD_LABEL } from '@/src/api';
import { useMediaAutoLoad } from '@/src/hooks/useConnectionQuality';
import { TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { SectionHeading } from '@/components/SectionHeading';
import { MediaAutoLoadSheet } from '@/components/chat/MediaAutoLoadSheet';
import { useMutationState } from '@tanstack/react-query';
import { useOutboxWaiting } from '@/src/lib/outbox';
import { useMoneyOutbox } from '@/src/lib/money-outbox';
import { toast } from '@/src/lib/toast';
import { sizeText } from '@/src/lib/size-text';

interface SettingsRow {
  icon: LucideIcon;
  label: string;
  /** One line saying what the screen behind the row is for. */
  detail?: string;
  /** The value under the name: for one too long to share its line. */
  below?: boolean;
  value?: string;
  route?: string;
  /** Done here rather than on a screen of its own. */
  action?: 'rate' | 'media';
  badge?: number;
}

const APPEARANCE: Record<string, string> = { light: 'Light', dark: 'Dark', system: 'System' };

/**
 * Every setting, in one list: the Settings tab of your own page (You).
 *
 * It was a tab in the bottom bar, then a tab of Home, split at first into
 * "Profile & account" and "App" halves. One list, because a second row of
 * tabs inside a tab would be one switch too many.
 *
 * It draws no scroll view; the page's carries it.
 */
export function SettingsList() {
  const { user, profile, signOut } = useAuth();
  const { preference } = useTheme();
  const { settings } = useProfileSettings();
  const { usage } = useUsage({ enabled: !!user?.id });
  const { offers: rewards } = usePromoOffers(!!user?.id);
  const { isOffline } = useOffline();
  // What this phone holds for the server: messages, money entries, and edits
  // React Query paused for want of a connection. "Synced" was shown while
  // offline changes sat unsent (board 337).
  const pausedEdits = useMutationState({ filters: { predicate: (m) => m.state.isPaused } }).length;
  const queuedMoney = useMoneyOutbox().filter((e) => !e.error).length;
  const waitingToSync = useOutboxWaiting() + queuedMoney + pausedEdits;
  const { setting: mediaSetting } = useMediaAutoLoad();
  const [mediaOpen, setMediaOpen] = useState(false);
  const version = Constants.expoConfig?.version ?? '1.0';

  // The auth guard in (app)/_layout.tsx handles the redirect once the session
  // clears, so no manual navigation is needed here.
  const confirm = useConfirm();
  const handleSignOut = () =>
    confirm.ask({
      title: 'Sign out?',
      message: 'You will need to sign in again to continue.',
      confirmLabel: 'Sign out',
      busyLabel: 'Signing out…',
      onConfirm: () => signOut.mutateAsync(),
    });

  const rateVirgo = async () => {
    try {
      const storeUrl = StoreReview.storeUrl();
      // Tried, not asked about: see help.tsx — canOpenURL says no on Android
      // 11+ for anything the manifest does not declare.
      if (storeUrl) {
        try {
          await Linking.openURL(storeUrl);
          return;
        } catch {
          // Fall through to the in-app review.
        }
      }
      if (await StoreReview.isAvailableAsync()) {
        await StoreReview.requestReview();
        return;
      }
      toast({ text: 'You can rate Virgo in the installed iOS or Android app.', icon: 'none' });
    } catch {
      toast({ text: 'Couldn’t open the store. Try again from the installed app.', icon: 'failed' });
    }
  };

  const sections: { title: string; rows: SettingsRow[] }[] = [
    {
      title: 'Account',
      rows: [
        {
          icon: UserCogIcon,
          label: 'Account & security',
          detail: 'Email, password, pause or delete',
          route: '/settings/account',
        },
        {
          icon: ShieldIcon,
          label: 'Two-factor authentication',
          detail: 'A code sent to your email when signing in',
          value: profile?.twoFactorEnabled ? 'On' : 'Off',
          route: '/settings/two-factor',
        },
        {
          icon: MonitorSmartphoneIcon,
          label: 'Devices',
          detail: 'Where you are signed in, and signing one out',
          route: '/settings/devices',
        },
        // No "Edit profile" row: About, two tabs along, opens with it.
        {
          icon: GlobeIcon,
          label: 'Public profile',
          detail: 'Your virgo.ph address, and the work you show on it',
          value: settings ? (settings.published ? 'On' : 'Off') : undefined,
          route: '/settings/public-profile',
        },
        {
          icon: GiftIcon,
          label: 'Rewards',
          detail: 'Offers waiting for you, and your invite code',
          route: '/rewards',
          badge: rewards.length,
        },
      ],
    },
    {
      // Everything about what you keep here and what it takes up. It was
      // split between Account and a section of one row.
      title: 'Your files',
      rows: [
        {
          icon: HardDriveIcon,
          // One screen now: Sync & storage was folded into it (board 301).
          label: 'Storage',
          detail: 'What uses your space, this phone, your plan',
          // Nothing until usage has loaded: the hook's fallback is 0, and
          // "0 MB" while offline would read as an empty account.
          value: usage
            ? `${sizeText(usage.storage.usedBytes)}${
                usage.storage.limitBytes != null ? ` of ${sizeText(usage.storage.limitBytes)}` : ''
              }`
            : undefined,
          route: '/settings/storage',
        },
        {
          icon: Trash2Icon,
          label: 'Recently deleted',
          detail: 'Albums and workspaces you deleted, for 30 days',
          route: '/workspaces/deleted',
        },
        {
          icon: CloudIcon,
          label: 'Offline sync',
          detail: 'What works without a connection',
          value: waitingToSync > 0 ? `${waitingToSync} waiting` : isOffline ? 'Offline' : 'Synced',
          route: '/settings/offline',
        },
      ],
    },
    {
      title: 'Preferences',
      rows: [
        {
          icon: PaletteIcon,
          label: 'Appearance',
          detail: 'Light, dark, or follow your device',
          value: APPEARANCE[preference],
          route: '/settings/theme',
        },
        {
          icon: BellIcon,
          label: 'Notification settings',
          detail: 'Sounds for messages, events and everything else',
          route: '/settings/notifications',
        },
        {
          // Under the chat sounds: on a weak or costly signal, messages come
          // first. Kept per phone, so it is set here rather than on the account.
          icon: ImageIcon,
          label: 'Media in chats',
          detail: 'Load photos, films and voice notes automatically',
          value: MEDIA_AUTO_LOAD_LABEL[mediaSetting],
          below: true,
          action: 'media',
        },
      ],
    },
    {
      title: 'Privacy',
      rows: [
        {
          icon: LockIcon,
          label: 'Privacy',
          detail: 'Who can find you, and your data',
          route: '/settings/privacy',
        },
        {
          icon: UserXIcon,
          label: 'Blocked people',
          detail: 'People you’ve blocked, and how to unblock them',
          route: '/settings/blocked',
        },
      ],
    },
    {
      title: 'Help',
      rows: [
        {
          icon: LifeBuoyIcon,
          label: 'Support',
          detail: 'Ask us anything — we answer in the app',
          route: '/support',
        },
        {
          icon: HelpCircleIcon,
          label: 'Help center',
          detail: 'Answers to common questions',
          route: '/settings/help',
        },
        {
          icon: FileTextIcon,
          label: 'Terms & Privacy Policy',
          route: '/legal',
        },
        {
          icon: StarIcon,
          label: 'Rate Virgo',
          detail: 'Leave a review in your app store',
          action: 'rate',
        },
        {
          icon: InfoIcon,
          label: 'About Virgo',
          value: `v${version}`,
          route: '/settings/about',
        },
      ],
    },
  ];

  return (
    <View className="px-5 pt-5 gap-5">
      {sections.map((section) => (
        <Section
          key={section.title}
          title={section.title}
          rows={section.rows}
          onRate={rateVirgo}
          onMedia={() => setMediaOpen(true)}
        />
      ))}

      {/* On its own, and plain: it is the one row here that takes you out. */}
      <TextButton
        tone="danger"
        icon={LogOutIcon}
        label="Sign out"
        busy={signOut.isPending && 'Signing out…'}
        onPress={handleSignOut}
      />
      {confirm.element}

      <MediaAutoLoadSheet visible={mediaOpen} onClose={() => setMediaOpen(false)} />
    </View>
  );
}

/**
 * One group of settings: its name and a card of rows.
 *
 * A row is one line — icon, name, what it is set to — at 52pt. Each used to
 * carry a sentence under its name and an icon in its own colour, which made
 * seventeen rows read as seventeen different things. The sentence is still
 * what a screen reader hears.
 */
function Section({
  title,
  rows,
  onRate,
  onMedia,
}: {
  title: string;
  rows: SettingsRow[];
  onRate?: () => void;
  onMedia?: () => void;
}) {
  return (
    <View className="gap-2">
      <SectionHeading>{title}</SectionHeading>
      <FormCard>
        {rows.map((row, i) => (
          <ListRow
            key={row.label}
            first={i === 0}
            icon={row.icon}
            title={row.label}
            value={row.below ? undefined : row.value}
            note={row.below ? row.value : undefined}
            onPress={
              row.action === 'rate' ? onRate : row.action === 'media' ? onMedia : () => router.push(row.route as never)
            }
            accessibilityLabel={[row.label, row.value, row.badge ? `${row.badge} waiting` : null].filter(Boolean).join(', ')}
            accessibilityHint={row.detail}
            count={row.badge}
          />
        ))}
      </FormCard>
    </View>
  );
}
