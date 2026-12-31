import { useState } from 'react';
import { Text, View } from 'react-native';
import { RemoteImage } from '@/components/RemoteImage';

/**
 * Somebody's picture in a circle, or their initial: until they have one, and
 * when it will not load.
 *
 * One component for the feed's row of faces, a post's byline and everything
 * said under it, so the sizes of one face cannot come to look like different
 * people.
 */
export function PersonFace({
  name,
  url,
  size,
}: {
  name: string;
  url: string | null | undefined;
  size: number;
}) {
  // The picture that would not load, so a new one is still tried.
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <View
      className="rounded-full overflow-hidden bg-primary/10 items-center justify-center"
      style={{ width: size, height: size }}
    >
      {url && failed !== url ? (
        <RemoteImage source={{ uri: url }} style={{ width: size, height: size }} onError={() => setFailed(url)} />
      ) : (
        <Text
          // Sized to its circle, which does not grow with the system's text.
          allowFontScaling={false}
          className="text-primary font-bold"
          style={{ fontSize: Math.round(size * 0.4), lineHeight: Math.round(size * 0.5) }}
        >
          {(name.trim().charAt(0) || '?').toUpperCase()}
        </Text>
      )}
    </View>
  );
}
