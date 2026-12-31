import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, usePathname } from 'expo-router';
import { AlertTriangleIcon } from 'lucide-react-native';
import { EmptyState } from '@/components/EmptyState';
import { goBackOr } from '@/components/ScreenHeader';

/**
 * Fallback for any unmatched route.
 *
 * Without this file Expo Router renders its built-in "Unmatched Route" debug
 * page, which looks like a crash to anyone testing the app. This at least
 * names the bad path and offers a way back.
 */
export default function NotFoundScreen() {
  const pathname = usePathname();
  const says = 'This link does not lead anywhere in the app. It may be old, or mistyped.';

  return (
    <SafeAreaView edges={['top', 'bottom']} className="flex-1 bg-background">
      <View className="flex-1 justify-center">
        <EmptyState
          icon={AlertTriangleIcon}
          title="Screen not found"
          body={pathname ? `${says}\n${pathname}` : says}
          action={{
            // Opened by the link itself, there is nothing behind it to go back to.
            label: router.canGoBack() ? 'Go back' : 'Go to Home',
            onPress: () => goBackOr(),
          }}
        />
      </View>
    </SafeAreaView>
  );
}
