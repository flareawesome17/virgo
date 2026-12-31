import { Text, View } from 'react-native';
import { PersonFace } from '@/components/PersonFace';
import { RemoteImage } from '@/components/RemoteImage';
import type { Conversation } from '@/src/api';

/**
 * Whether a chat is a workspace's team chat, which wears a rounded square
 * rather than a circle: it stands for a studio, not a person.
 */
export function isTeamChat(c: Pick<Conversation, 'origin'> | null | undefined): boolean {
  return c?.origin === 'workspace';
}

/**
 * A person's face, as the rest of the app draws it (PersonFace), and a
 * group's photo, or its initial.
 *
 * A group's photo is avatar-sized and always loads, like a profile picture,
 * on any connection. With none, the group's initial sits on a quieter tint
 * than a person's, so a group never passes for somebody.
 */
export function ChatAvatar({
  name,
  url,
  size = 40,
  group = false,
  square = false,
}: {
  name: string;
  url?: string | null;
  size?: number;
  group?: boolean;
  /** A team chat's rounded square. */
  square?: boolean;
}) {
  if (!group && !square) return <PersonFace name={name} url={url} size={size} />;
  const shape = {
    width: size,
    height: size,
    borderRadius: square ? Math.round(size * 0.28) : size / 2,
  };
  if (url) return <RemoteImage source={{ uri: url }} style={shape} />;
  return (
    <View
      className={`items-center justify-center ${group ? 'bg-muted' : 'bg-primary/10'}`}
      style={shape}
    >
      <Text
        // Sized to its shape, which does not grow with the system's text.
        allowFontScaling={false}
        className={`font-bold ${group ? 'text-secondary-foreground' : 'text-primary'}`}
        style={{ fontSize: Math.round(size * 0.4) }}
      >
        {(name.trim().charAt(0) || '?').toUpperCase()}
      </Text>
    </View>
  );
}
