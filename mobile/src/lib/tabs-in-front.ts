/** As much of a navigator's state as this needs to know. */
export interface ScreenState {
  type?: string;
  index?: number;
  routes: { state?: ScreenState }[];
}

/**
 * Whether the tabs are what is on screen, rather than a page opened over them.
 *
 * Follows the screen in front down from the root. The tabs stay underneath
 * every page opened over them, so looking for them anywhere would always say
 * yes.
 */
export function tabsInFront(root: ScreenState | undefined): boolean {
  let at = root;
  while (at) {
    if (at.type === 'tab') return true;
    at = at.routes[at.index ?? at.routes.length - 1]?.state;
  }
  return false;
}
