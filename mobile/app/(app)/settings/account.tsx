import { View, Text, ScrollView, Pressable, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href } from 'expo-router';
import {
  MailIcon,
  UserIcon,
  CalendarDaysIcon,
  LogOutIcon,
  ChevronRightIcon,
  KeyRoundIcon,
  ShieldCheckIcon,
  UserXIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useAuth, useTheme } from '@/src/hooks';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PALETTES } from '@/theme';

cssInterop(MailIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(UserIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(CalendarDaysIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(LogOutIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(ChevronRightIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(KeyRoundIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(ShieldCheckIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(UserXIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

interface Row {
  icon: typeof MailIcon;
  label: string;
  value?: string;
  color: string;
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
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { user, session, signOut } = useAuth();

  const createdAt = session?.user?.createdAt
    ? new Date(session.user.createdAt).toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      })
    : null;

  const handleSignOut = () => {
    Alert.alert('Sign out', 'You will need to sign in again to continue.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: () =>
          // Settled, not success: offline, the tokens are already gone and the
          // server simply never heard about it.
          signOut.mutate(undefined, {
            onSettled: () => router.replace('/(auth)/welcome'),
          }),
      },
    ]);
  };

  const details: Row[] = [
    {
      icon: MailIcon,
      label: 'Email',
      value: user?.email ?? '—',
      color: palette.primary,
      route: '/settings/email',
    },
    {
      icon: UserIcon,
      label: 'Display name',
      value: session?.user?.displayName || 'Not set',
      color: palette.accent,
    },
    ...(createdAt
      ? [{ icon: CalendarDaysIcon, label: 'Member since', value: createdAt, color: palette.warning }]
      : []),
  ];

  const security: Row[] = [
    { icon: KeyRoundIcon, label: 'Change password', color: palette.primary, route: '/settings/password' },
    {
      icon: ShieldCheckIcon,
      label: 'Two-factor authentication',
      color: palette.success,
      route: '/settings/two-factor',
    },
    // Here as well as under Privacy: this is where people, and app reviewers,
    // look for it.
    {
      icon: UserXIcon,
      label: 'Pause or delete account',
      color: palette.destructive,
      route: '/settings/privacy',
    },
  ];

  const card = (rows: Row[]) => (
    <View
      className="bg-card rounded-2xl overflow-hidden"
      style={{ shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
    >
      {rows.map((row, i) => {
        const Icon = row.icon;
        const content = (
          <>
            <View
              style={{
                width: 32, height: 32, borderRadius: 10,
                backgroundColor: `${row.color}14`,
                alignItems: 'center', justifyContent: 'center',
              }}
            >
              <Icon size={15} color={row.color} />
            </View>
            <Text className="text-foreground text-body font-semibold flex-1">{row.label}</Text>
            {row.value ? (
              <Text className="text-muted-foreground text-meta flex-shrink" numberOfLines={1}>
                {row.value}
              </Text>
            ) : null}
            {row.route ? <ChevronRightIcon size={16} className="text-muted-foreground" /> : null}
          </>
        );
        const style =
          i < rows.length - 1
            ? { borderBottomWidth: 1, borderBottomColor: palette.muted }
            : undefined;
        return row.route ? (
          <Pressable
            key={row.label}
            onPress={() => router.push(row.route!)}
            accessibilityRole="button"
            accessibilityLabel={row.value ? `${row.label}, ${row.value}` : row.label}
            className="flex-row items-center gap-3 px-4 py-3.5 min-h-14 active:opacity-60"
            style={style}
          >
            {content}
          </Pressable>
        ) : (
          <View
            key={row.label}
            className="flex-row items-center gap-3 px-4 py-3.5 min-h-14"
            style={style}
          >
            {content}
          </View>
        );
      })}
    </View>
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 120 }}>
        <ScreenHeader title="Account" />

        <View className="px-5 mt-5">{card(details)}</View>

        <View className="px-5 mt-6">
          <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 px-1">
            Security
          </Text>
          {card(security)}
        </View>

        <View className="px-5 mt-6">
          <Pressable
            onPress={handleSignOut}
            disabled={signOut.isPending}
            accessibilityRole="button"
            className="bg-card rounded-2xl px-4 py-3.5 flex-row items-center justify-center gap-2 active:scale-[0.97]"
            style={{ shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
          >
            <LogOutIcon size={16} className="text-destructive" />
            <Text className="text-destructive text-body font-bold">
              {signOut.isPending ? 'Signing out...' : 'Sign out'}
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
