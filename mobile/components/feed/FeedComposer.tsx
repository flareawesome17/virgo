import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { ImageIcon, PlayIcon, type LucideIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { PersonFace } from '@/components/PersonFace';
import { useMe } from './parts';

for (const Icon of [ImageIcon, PlayIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * The way to post, at the head of a feed with no faces over it: a first day
 * with nobody connected yet. Once there are faces, "Post" leads them instead.
 *
 * Photos and Film open the same form with its picker already on one of them.
 */
export function FeedComposer() {
  const me = useMe();
  return (
    <View className="h-16 mt-1 mb-2 pl-4 pr-3 bg-card flex-row items-center gap-[11px]">
      <Pressable
        onPress={() => router.push('/showcase/new')}
        accessibilityRole="button"
        accessibilityLabel="Post your work"
        className="flex-1 min-w-0 h-full flex-row items-center gap-[11px] active:opacity-60"
      >
        <PersonFace name={me.name} url={me.avatarUrl} size={40} />
        <Text className="flex-1 text-muted-foreground text-body" numberOfLines={1}>
          What are you working on?
        </Text>
      </Pressable>
      <Start icon={ImageIcon} tone="text-success" label="Post photos" pick="photos" />
      <Start icon={PlayIcon} tone="text-info" label="Post a film" pick="film" />
    </View>
  );
}

function Start({
  icon: Icon,
  tone,
  label,
  pick,
}: {
  icon: LucideIcon;
  tone: string;
  label: string;
  pick: 'photos' | 'film';
}) {
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/showcase/new', params: { pick } })}
      accessibilityRole="button"
      accessibilityLabel={label}
      // 40pt to look at, 44pt to touch.
      hitSlop={{ top: 2, bottom: 2 }}
      className="w-11 h-10 rounded-[13px] bg-muted items-center justify-center active:opacity-60"
    >
      <Icon size={18} className={tone} />
    </Pressable>
  );
}
