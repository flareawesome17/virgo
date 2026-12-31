import { Pressable, Text, View, type LayoutChangeEvent } from 'react-native';
import { router } from 'expo-router';
import { ProfileAvatar } from '@/components/ProfileParts';
import { useAvatarEditor } from '@/components/ProfilePhotoEditors';
import { townOf } from '@/components/feed/parts';
import { useAuth, useMyShowcases, useProfilePage } from '@/src/hooks';
import { showcaseStatus, titleFromRoles } from '@/src/api';
import { goToTab } from '@/src/lib/navigation';

const PHOTO = 84;

/**
 * The head of your own page: your photo, your name and what you do where,
 * three figures, and the two things you come here to do.
 *
 * Laid out as a profile is anywhere else, so the page reads as you rather
 * than as a settings screen. The photo changes where it sits.
 */
export function YouHeader({
  onPosts,
  onLayout,
}: {
  /** The posts figure opens the posts. */
  onPosts: () => void;
  onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const { user, profile } = useAuth();
  const { page } = useProfilePage();
  const posts = useMyShowcases();
  const avatar = useAvatarEditor();

  const name = profile?.displayName?.trim() || user?.email.split('@')[0] || '';
  const title =
    profile?.title?.trim() || titleFromRoles([...(profile?.roles ?? []), ...(profile?.customRoles ?? [])]);
  const town = townOf(profile?.location);
  const what = title && town ? `${title} in ${town}` : title || town;
  // The ones other people can see: a draft is in the grid, not in the count.
  const live = posts.data === undefined
    ? undefined
    : posts.showcases.filter((showcase) => showcaseStatus(showcase) === 'live').length;

  return (
    <View onLayout={onLayout} className="px-5 pt-1.5 pb-3">
      <View className="flex-row items-center gap-4">
        <ProfileAvatar
          url={profile?.avatarUrl ?? null}
          name={name}
          size={PHOTO}
          onEdit={avatar.choose}
          busy={avatar.busy}
        />
        <View className="flex-1 min-w-0">
          <Text accessibilityRole="header" numberOfLines={2} className="text-foreground text-display font-bold tracking-tight">
            {name}
          </Text>
          {what ? (
            <Text numberOfLines={2} className="text-secondary-foreground text-body mt-0.5">
              {what}
            </Text>
          ) : null}
        </View>
      </View>

      <View className="flex-row mt-4">
        <Figure
          value={page?.stats?.connections}
          one="connection"
          many="connections"
          onPress={() => goToTab('/(app)/(tabs)/connect?view=people')}
        />
        <Figure value={live} one="post" many="posts" onPress={onPosts} />
        {/* Nothing lists finished work yet, so this one only reports. */}
        <Figure value={page?.stats?.jobsDone} one="job done" many="jobs done" />
      </View>

      <View className="flex-row gap-2 mt-3">
        <Pressable
          onPress={() => router.push('/settings/profile')}
          accessibilityRole="button"
          className="flex-1 min-h-11 rounded-full bg-muted items-center justify-center active:opacity-60"
        >
          <Text className="text-foreground text-body font-semibold">Edit profile</Text>
        </Pressable>
        <Pressable
          onPress={() => router.push('/showcase/new')}
          accessibilityRole="button"
          className="flex-1 min-h-11 rounded-full bg-action-soft items-center justify-center active:opacity-60"
        >
          <Text className="text-action-soft-foreground text-body font-semibold">New post</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** A dash until the number is known: a nought would be a claim about you. */
function Figure({
  value,
  one,
  many,
  onPress,
}: {
  value: number | undefined;
  one: string;
  many: string;
  onPress?: () => void;
}) {
  const label = value === 1 ? one : many;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={value === undefined ? label : `${value} ${label}`}
      className="flex-1 min-h-11 justify-center active:opacity-60"
    >
      <Text className="text-foreground text-heading font-bold" style={{ fontVariant: ['tabular-nums'] }}>
        {value === undefined ? '–' : value > 9999 ? '9,999+' : value.toLocaleString('en-US')}
      </Text>
      <Text className="text-muted-foreground text-meta">{label}</Text>
    </Pressable>
  );
}
