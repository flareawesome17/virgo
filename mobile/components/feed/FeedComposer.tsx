import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { ImageIcon, PlayIcon } from 'lucide-react-native';
import { IconButton } from '@/components/Button';
import { PersonFace } from '@/components/PersonFace';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';
import { useMe } from './parts';

const start = (pick: 'photos' | 'film') =>
  router.push({ pathname: '/showcase/new', params: { pick } });

/**
 * The way to post, at the head of a feed with no faces over it: a first day
 * with nobody connected yet. Once there are faces, "Post" leads them instead.
 *
 * Photos and Film open the same form with its picker already on one of them.
 */
export function FeedComposer() {
  const me = useMe();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  return (
    <View className="h-16 mt-1 mb-2 px-5 bg-card flex-row items-center gap-3">
      <Pressable
        onPress={() => router.push('/showcase/new')}
        accessibilityRole="button"
        accessibilityLabel="Post your work"
        className="flex-1 min-w-0 h-full flex-row items-center gap-3 active:opacity-60"
      >
        <PersonFace name={me.name} url={me.avatarUrl} size={40} />
        <Text className="flex-1 text-muted-foreground text-body" numberOfLines={1}>
          What are you working on?
        </Text>
      </Pressable>
      <IconButton
        filled
        icon={ImageIcon}
        color={palette.success}
        label="Post photos"
        onPress={() => start('photos')}
      />
      <IconButton
        filled
        icon={PlayIcon}
        color={palette.info}
        label="Post a film"
        onPress={() => start('film')}
      />
    </View>
  );
}
