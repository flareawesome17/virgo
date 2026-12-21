import { View, Text, Pressable, ScrollView } from 'react-native';
import { useState } from 'react';
import { SparklesIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useAuth, useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';
import { BottomSheet } from '@/components/BottomSheet';
import { useAppleFinishing } from '@/src/lib/apple-sign-in';
import { RolePicker } from '@/components/RolePicker';
import { alertError } from '@/src/lib/toast';

cssInterop(SparklesIcon, {
  className: { target: 'style', nativeStyleToProp: { color: true } },
});

/**
 * Asks accounts created before roles existed to pick theirs.
 *
 * Roles are required at sign-up, but everyone who joined before that has an
 * empty array — and an empty array means invisible in Nearby, which is where
 * work comes from. Leaving it to a settings screen would mean it never got
 * filled in.
 *
 * Deliberately not dismissible by tapping outside or by the back button: the
 * whole reason it exists is that the alternative is people never doing it.
 * There is still a "Not now" — a modal with no way out is worse than an empty
 * profile — but it has to be chosen, and it comes back next launch.
 *
 * Mounted once, app-wide, inside the authenticated layout.
 */
export function RolesRequiredSheet() {
  const { profile, isAuthenticated, updateProfile } = useAuth();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [picked, setPicked] = useState<string[]>([]);
  const [postponed, setPostponed] = useState(false);
  // A new Apple or Google account is being asked the same thing, with the rest, on
  // "Almost there": one question is enough.
  const finishing = useAppleFinishing();

  const needsRoles =
    isAuthenticated &&
    !finishing &&
    !!profile &&
    (profile.roles ?? []).length + (profile.customRoles ?? []).length === 0;

  const save = () => {
    updateProfile.mutate(
      { roles: picked },
      {
        onError: (err: any) =>
          alertError('Couldn’t save', err),
      },
    );
  };

  // Rendered either way, so that saving or "Not now" lets it slide away rather
  // than vanish.
  return (
    <BottomSheet
      visible={needsRoles && !postponed}
      onClose={() => {}}
      dismissible={false}
      handle={false}
      surface="background"
    >
      <View className="px-5 pt-5 pb-3">
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: 14,
            backgroundColor: `${palette.primary}22`,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <SparklesIcon size={20} className="text-primary" />
        </View>

        <Text className="text-foreground text-title font-bold tracking-tight mt-3">
          What do you do on a shoot?
        </Text>
        <Text className="text-muted-foreground text-meta mt-2 leading-5">
          {profile?.signsInWithApple
            ? 'Apple told us who you are, not what you do. '
            : profile?.signsInWithGoogle
              ? 'Google told us who you are, not what you do. '
              : 'Your account was made before we asked this. '}
          It is how people find
          each other in Nearby — somebody looking to hire a photographer or an
          SDE editor searches by role, so without one you do not appear at
          all. Pick everything that applies.
        </Text>

        <ScrollView
          style={{ maxHeight: 260 }}
          showsVerticalScrollIndicator={false}
          className="mt-4"
        >
          <RolePicker selected={picked} onChange={setPicked} />
        </ScrollView>

        <View className="flex-row gap-3 mt-6">
          <Pressable
            onPress={() => setPostponed(true)}
            accessibilityRole="button"
            className="flex-1 bg-card rounded-2xl py-3.5 items-center active:scale-[0.97]"
          >
            <Text className="text-muted-foreground text-control font-semibold">
              Not now
            </Text>
          </Pressable>
          <Pressable
            onPress={save}
            disabled={picked.length === 0 || updateProfile.isPending}
            accessibilityRole="button"
            accessibilityState={{ disabled: picked.length === 0 || updateProfile.isPending }}
            className={`flex-[1.6] rounded-2xl py-3.5 items-center active:scale-[0.97] ${
              picked.length > 0 ? 'bg-action' : 'bg-muted'
            }`}
          >
            <Text
              className={`text-control font-bold ${
                picked.length > 0 ? 'text-white' : 'text-muted-foreground'
              }`}
            >
              {updateProfile.isPending
                ? 'Saving…'
                : `Save${picked.length > 0 ? ` (${picked.length})` : ''}`}
            </Text>
          </Pressable>
        </View>
      </View>
    </BottomSheet>
  );
}
