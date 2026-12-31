import { Platform } from 'react-native';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

/**
 * The typing cursor, its handle and the marked words, in the app's colour.
 *
 * Android draws them in its own green unless a field says otherwise, inside a
 * border that is terracotta. An iPhone keeps the blue everybody knows there.
 */
export function useCaret() {
  const { isDark } = useTheme();
  if (Platform.OS !== 'android') return null;
  const { primary } = isDark ? PALETTES.dark : PALETTES.light;
  return { cursorColor: primary, selectionHandleColor: primary, selectionColor: `${primary}40` };
}
