import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * The app's distances, for the styles that take numbers: a list's
 * contentContainerStyle above all. In classes the same steps are `px-5` (20),
 * `p-4` (14), `gap-4` (14), `gap-3` (10.5) and `gap-2` (7).
 *
 * A screen's header, its cards and the button pinned under them read their
 * margin from here or from `px-5`, so their edges line up.
 */

/** From the screen's edge to whatever is on it. */
export const PAGE_MARGIN = 20;
/** Inside a card or a row. */
export const CARD_PADDING = 14;
/** Between two cards. */
export const CARD_GAP = 14;
/** Between two sections of a page. */
export const SECTION_GAP = 20;

/**
 * What a scrolling page keeps clear at its foot: the phone's own bottom edge
 * and some room to breathe. On a tab it is useTabBottomInset (TabScreen).
 */
export function usePageBottom(): number {
  return useSafeAreaInsets().bottom + 32;
}
