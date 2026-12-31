import { useCallback, useState } from 'react';
import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import { KeepSheet } from '@/components/KeepSheet';
import { useAuth, useShelfActions } from '@/src/hooks';
import { ApiError, type FeedItem } from '@/src/api';
import { clearLastShelf, getLastShelf, setLastShelf } from '@/src/lib/last-shelf';
import { profileActionMessage } from '@/src/lib/profile-media';
import { dismissToast, toast } from '@/src/lib/toast';

/**
 * Keep, in one tap.
 *
 * Every Keep opened a sheet to choose a shelf, even for somebody with one
 * shelf who keeps everything on it. Now Keep goes to the shelf used last, at
 * once, and says where — "Kept to Light · Change" — with Change opening the
 * sheet for another shelf, a note, or to take it off. The first Keep, and a
 * Keep on something already kept, still open the sheet — that is where it is
 * moved to another shelf or taken off.
 *
 * Returns the handlers and the sheet, which the screen renders. `choose` skips
 * the one-tap keep and opens the sheet, for a long press on the bookmark.
 */
export function useKeepFlow() {
  const { user } = useAuth();
  const { keep } = useShelfActions();
  const [sheetItem, setSheetItem] = useState<FeedItem | null>(null);

  const onKeep = useCallback(
    async (item: FeedItem) => {
      // Already kept: the sheet is where it is moved or taken off.
      if (item.keptByMe || !user) {
        setSheetItem(item);
        return;
      }
      const last = await getLastShelf(user.id);
      if (!last) {
        setSheetItem(item);
        return;
      }
      if (Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
      toast({
        text: `Kept to ${last.name}`,
        action: { label: 'Change', onPress: () => setSheetItem({ ...item, keptByMe: true }) },
      });
      keep.mutate(
        { shelfId: last.id, showcaseId: item.id },
        {
          onError: (err) => {
            // The shelf has gone since: forget it, and ask where instead.
            if (err instanceof ApiError && err.status === 404) {
              clearLastShelf(user.id);
              dismissToast();
              setSheetItem(item);
              return;
            }
            toast({ text: profileActionMessage(err, 'keep'), icon: 'failed' });
          },
        },
      );
    },
    [user, keep],
  );

  const choose = useCallback((item: FeedItem) => setSheetItem(item), []);

  const element = (
    <KeepSheet
      item={sheetItem}
      onClose={() => setSheetItem(null)}
      onKept={(shelf) => {
        if (user) setLastShelf(user.id, shelf);
      }}
    />
  );

  return { onKeep, choose, element };
}
