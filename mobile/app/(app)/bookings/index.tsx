import { SafeAreaView } from 'react-native-safe-area-context';
import { BookingsList } from '@/components/BookingsList';
import { ScreenHeader } from '@/components/ScreenHeader';
import { usePageBottom } from '@/src/lib/layout';
import { goToTab } from '@/src/lib/navigation';

/**
 * Bookings, on their own.
 *
 * The same list as the Bookings tab under My jobs. This route exists so a
 * notification, or the web app's links, can land on it directly — a booking
 * notification without a booking id used to open `/bookings` and find nothing
 * there.
 */
export default function BookingsScreen() {
  const pageBottom = usePageBottom();
  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader title="Bookings" />
      <BookingsList bottomPadding={pageBottom} onBrowse={() => goToTab('/(app)/(tabs)/jobs?tab=browse')} />
    </SafeAreaView>
  );
}
