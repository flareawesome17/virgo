import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href } from 'expo-router';
import {
  CalendarDaysIcon,
  KeyRoundIcon,
  LogOutIcon,
  MailIcon,
  ShieldCheckIcon,
  UserIcon,
  UserXIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { useAuth } from '@/src/hooks';
import { TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { shortDate } from '@/src/lib/dates';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';

interface Row {
  icon: LucideIcon;
  label: string;
  value?: string;
  /** Rows with a route open it; the rest only show a value. */
  route?: Href;
}

/**
 * Account details for the signed-in user.
 *
 * Everything shown here comes from GET /auth/me — nothing is hardcoded. The
 * settings row that linked here previously pointed at a screen that did not
 * exist and displayed a placeholder email.
 */
export default function AccountSettingsScreen() {
  const { user, session, signOut } = useAuth();
  const bottom = usePageBottom();

  const confirm = useConfirm();
  const handleSignOut = () =>
    confirm.ask({
      title: 'Sign out?',
      message: 'You will need to sign in again to continue.',
      confirmLabel: 'Sign out',
      busyLabel: 'Signing out…',
      onConfirm: () =>
        signOut
          // Settled, not success: offline, the tokens are already gone and the
          // server simply never heard about it. No error to show for it either.
          .mutateAsync(undefined, { onSettled: () => router.replace('/(auth)/welcome') })
          .catch(() => undefined),
    });

  const details: Row[] = [
    { icon: MailIcon, label: 'Email', value: user?.email ?? '—', route: '/settings/email' },
    {
      icon: UserIcon,
      label: 'Display name',
      value: session?.user?.displayName || 'Not set',
      route: '/settings/profile',
    },
    ...(session?.user?.createdAt
      ? [{ icon: CalendarDaysIcon, label: 'Member since', value: shortDate(session.user.createdAt) }]
      : []),
  ];

  const security: Row[] = [
    { icon: KeyRoundIcon, label: 'Change password', route: '/settings/password' },
    { icon: ShieldCheckIcon, label: 'Two-factor authentication', route: '/settings/two-factor' },
    // Here as well as under Privacy: this is where people, and app reviewers,
    // look for it.
    { icon: UserXIcon, label: 'Pause or delete account', route: '/settings/privacy?focus=close' },
  ];

  const card = (rows: Row[]) => (
    <FormCard>
      {rows.map(({ icon, label, value, route }, i) => (
        <ListRow
          key={label}
          first={i === 0}
          icon={icon}
          title={label}
          // Under the name, not at the right: an email address is too long to share its line.
          note={value}
          onPress={route ? () => router.push(route) : undefined}
        />
      ))}
    </FormCard>
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader title="Account & security" />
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
        {card(details)}

        <View className="gap-2">
          <SectionHeading>Security</SectionHeading>
          {card(security)}
        </View>

        <TextButton
          tone="danger"
          icon={LogOutIcon}
          label="Sign out"
          busy={signOut.isPending && 'Signing out…'}
          onPress={handleSignOut}
        />
      </ScrollView>
      {confirm.element}
    </SafeAreaView>
  );
}
