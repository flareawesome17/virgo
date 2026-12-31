import { Text, View } from 'react-native';
import { WifiOffIcon } from 'lucide-react-native';
import { useOffline, useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

/**
 * "No connection · showing what's saved", under a screen's header.
 *
 * Only Messages, a chat and the photo editor said so. Everywhere else a list
 * read from the phone looked like today's, with nothing to say it might not
 * be. ScreenHeader and TabScreen draw it, so a screen does not have to; Home,
 * You and a workspace, which have tops of their own, place it themselves.
 */
export function OfflineStrip({ className = '' }: { className?: string }) {
  const { isOffline } = useOffline();
  const { isDark } = useTheme();
  if (!isOffline) return null;
  return (
    <View className={`mx-5 mb-2 px-3.5 py-2 rounded-[14px] flex-row items-center gap-2 bg-warning/10 ${className}`} accessibilityRole="alert">
      <WifiOffIcon size={15} color={(isDark ? PALETTES.dark : PALETTES.light).warning} />
      <Text className="flex-1 text-warning text-meta font-semibold">No connection · showing what’s saved</Text>
    </View>
  );
}
