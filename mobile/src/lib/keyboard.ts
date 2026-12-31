import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Dimensions,
  Keyboard,
  LayoutAnimation,
  Platform,
  TextInput,
  type KeyboardEvent,
  type KeyboardTypeOptions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView,
  type View,
} from 'react-native';

/**
 * Whether the keyboard is up, on both platforms.
 *
 * Only iOS was tracked, so on Android the composer kept the navigation bar's
 * padding under it while the keyboard covered that strip, and sat that much
 * above the keyboard.
 */
export function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const show = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hide = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const a = Keyboard.addListener(show, () => setUp(true));
    const b = Keyboard.addListener(hide, () => setUp(false));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);
  return up;
}

/**
 * Which keyboard a field brings up. Android's number pad is shorter than its
 * letters, by the row of suggestions above them.
 */
type KeySort = 'digits' | 'letters';

/** About that row, for a phone whose letters have not been seen yet. */
const SUGGESTIONS = 48;

/** How tall each was when it was last up. */
const heights: Partial<Record<KeySort, number>> = {};
/** The keyboard of the field being typed in; null when that is not known. */
let sort: KeySort | null = null;
let lastSort: KeySort = 'letters';
const sortListeners = new Set<() => void>();

/** Said by the shared fields as they take focus. */
export function fieldFocused(keyboardType?: KeyboardTypeOptions) {
  sort = /^(number-pad|decimal-pad|numeric|phone-pad)$/.test(keyboardType ?? '') ? 'digits' : 'letters';
  if (sort === lastSort) return;
  lastSort = sort;
  for (const listener of sortListeners) listener();
}

export function fieldBlurred() {
  sort = null;
}

/** Typing has moved from a number to words, or back. */
export function onKeySort(listener: () => void): () => void {
  sortListeners.add(listener);
  return () => {
    sortListeners.delete(listener);
  };
}

/** The keyboard is this tall, for the field that has it. */
export function rememberKeyboardHeight(height: number) {
  if (sort && height > 0) heights[sort] = height;
}

/**
 * How tall the keyboard has become, for a sheet on Android, when it was `now`
 * and the sort of field has changed. The system tells the app only when the
 * keyboard opens and closes, and a sheet is a window of its own, where
 * AndroidKeyboardHeight hears nothing either. So it is what that keyboard was
 * last, or a fair guess: a little too high rather than a button under it.
 */
export function heightAfterSort(now: number): number {
  return heights[lastSort] ?? (lastSort === 'letters' ? now + SUGGESTIONS : now);
}

/** Anything on screen that can say where it is. */
type Measurable = {
  measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => void;
  measure?: (
    callback: (x: number, y: number, width: number, height: number, pageX: number, pageY: number) => void,
  ) => void;
};

/** Room left between a revealed field and the keyboard's top edge. */
const REVEAL_GAP = 24;

function measurable(node: unknown): Measurable | null {
  return node && typeof (node as Measurable).measureInWindow === 'function' ? (node as Measurable) : null;
}

/**
 * How far below the top of the screen measureInWindow counts from: on
 * Android, the status bar; elsewhere, nothing.
 *
 * Android says where the keyboard's top edge is on the screen, counted from
 * the very top. measureInWindow counts from the bottom of the status bar
 * instead (React Native takes the visible display frame's top off it). Compared
 * as they came, every form put the keyboard a status bar lower than it is: the
 * Save button rose that much too little, and the field being typed in stayed
 * partly under the keyboard. `measure` counts from the top of the screen, so
 * on any view the two differ by exactly that.
 */
function windowOffset(node: Measurable | null, done: (offset: number) => void) {
  if (Platform.OS !== 'android' || typeof node?.measure !== 'function') {
    done(0);
    return;
  }
  node.measure((_x, _y, _width, _height, _pageX, pageY) => {
    node.measureInWindow((_wx, windowY) => {
      const offset = pageY - windowY;
      done(Number.isFinite(offset) && offset > 0 ? offset : 0);
    });
  });
}

/**
 * Where a view starts, in the keyboard's terms: what a KeyboardAvoidingView
 * inside it needs as keyboardVerticalOffset when the view does not start at
 * the top of the window (the upload strip or the email banner pushes it down).
 *
 * measureInWindow, except on Android, where it counts from below the status
 * bar while the keyboard is placed from the top of the screen. There `measure`
 * is used: its pageY counts from the top. With measureInWindow, the chat's
 * composer sat a status bar under the keyboard's edge while an upload ran.
 */
export function measureScreenTop(node: unknown, done: (top: number) => void) {
  const target = measurable(node);
  if (!target) return;
  if (Platform.OS === 'android' && typeof target.measure === 'function') {
    target.measure((_x, _y, _width, _height, _pageX, pageY) => done(Math.max(0, Math.round(pageY))));
    return;
  }
  target.measureInWindow((_x, y) => done(Math.max(0, Math.round(y))));
}

/** The field being typed in: the host input on iOS and Android, the DOM node on the web. */
function focusedInput(): Measurable | null {
  const state = TextInput.State as { currentlyFocusedInput?: () => unknown; currentlyFocusedField?: () => unknown };
  // The web knows only the second. The phones answer it too, with a complaint
  // each time, and this is asked five times a second while the keyboard is up.
  return measurable(Platform.OS === 'web' ? state?.currentlyFocusedField?.() : state?.currentlyFocusedInput?.());
}

/** How long after a modal opens to look whether its field has its keyboard. */
const MODAL_LOOKS = [350, 800];

/**
 * Android: brings up the keyboard for the field a sheet or dialog opens on.
 *
 * `autoFocus` asks for it as the field is attached, when the modal's window may
 * not be the one in front yet, and Android then ignores the asking: the cursor
 * was in Add money's amount and no keyboard came. It went either way from one
 * opening to the next. So a moment later, a field focused since the modal
 * opened that still has no keyboard is focused again.
 */
export function useModalKeyboard(open: boolean) {
  useEffect(() => {
    if (Platform.OS !== 'android' || !open) return;
    const before = focusedInput();
    const timers = MODAL_LOOKS.map((wait) =>
      setTimeout(() => {
        const input = focusedInput() as (Measurable & { blur?: () => void; focus?: () => void }) | null;
        // The page's own field, under the modal, is not to be typed in now.
        if (!input || input === before || Keyboard.isVisible()) return;
        input.blur?.();
        input.focus?.();
      }, wait),
    );
    return () => timers.forEach(clearTimeout);
  }, [open]);
}

/** Moves the next layout with the keyboard, as KeyboardAvoidingView did on iOS. */
function followKeyboard(event?: KeyboardEvent) {
  if (Platform.OS !== 'ios' || !event?.duration) return;
  LayoutAnimation.configureNext({
    duration: event.duration,
    update: { type: LayoutAnimation.Types.keyboard, duration: event.duration },
  });
}

/**
 * Keeps the field being typed in above the keyboard, in a form that scrolls.
 *
 * KeyboardAvoidingView was meant to, and on a phone it did not. Android draws
 * edge to edge from SDK 54, where it can leave the form at full height; and
 * even where it did shrink the form, nothing scrolled the focused field back
 * into what was left. The Note, last on the new-entry form, stayed under the
 * keyboard while it was typed in, and so did the Notes on a new event.
 *
 * So this measures instead of assuming. When the keyboard comes up, or a field
 * takes focus while it is up, the field's place on screen is compared with the
 * keyboard's top edge (or the bottom of the scrolling part, when a footer sits
 * above the keyboard) and the form scrolls by exactly the overlap.
 *
 * Two ways to use it:
 *  - Alone, as the Money forms do: spread `onScroll`/`scrollEventThrottle` and
 *    `ref` on the ScrollView, add `room` to its bottom padding, and give every
 *    TextInput `onFocus`. The form gets the keyboard's height as room at its
 *    end, so even the last field can scroll clear of it.
 *  - Through KeyboardFrame and KeyboardScroll (components/KeyboardForm), which
 *    also lift a footer above the keyboard: `lifts` turns that on, and the
 *    frame's own bottom is measured against the keyboard, so the lift is only
 *    what the system did not already take away by resizing the window.
 */
export function useKeyboardAwareScroll(options?: {
  lifts?: boolean;
  /** Whether this screen is the one in front. Screens behind it stay mounted. */
  active?: () => boolean;
}) {
  const lifts = options?.lifts ?? false;
  const activeRef = useRef(options?.active);
  activeRef.current = options?.active;
  const scrollRef = useRef<ScrollView>(null);
  /** The scrolling part's box on screen, so a footer above the keyboard counts. */
  const viewportRef = useRef<View>(null);
  /** Everything the keyboard should push up: the scroller and its footer. */
  const frameRef = useRef<View>(null);
  const offset = useRef(0);
  const keyboardTop = useRef<number | null>(null);
  /** Android: the keyboard's foot, and what measureInWindow leaves out (see windowOffset). */
  const shownAt = useRef<{ foot: number; offset: number } | null>(null);
  const lastFocused = useRef<Measurable | null>(null);
  const [room, setRoom] = useState(0);
  const [lift, setLift] = useState(0);
  const liftRef = useRef(0);

  const reveal = useCallback(() => {
    const top = keyboardTop.current;
    const input = focusedInput() ?? lastFocused.current;
    if (top === null || !input) return;
    const scrollBy = (limit: number, viewportTop: number | null) => {
      input.measureInWindow((_x, y, _width, height) => {
        let overlap = y + height + REVEAL_GAP - limit;
        // A tall note keeps its first lines in view rather than its last.
        if (viewportTop !== null) overlap = Math.min(overlap, y - viewportTop - REVEAL_GAP);
        if (overlap > 0) scrollRef.current?.scrollTo({ y: offset.current + overlap, animated: true });
      });
    };
    const viewport = measurable(viewportRef.current);
    if (!viewport) {
      scrollBy(top, null);
      return;
    }
    viewport.measureInWindow((_vx, viewportY, _vw, viewportHeight) => {
      const limit = Math.min(top, viewportY + viewportHeight);
      // Only a field in the scrolling content: one in the footer (a reply box)
      // rises with the footer and has nothing to scroll to.
      // In the runtime since RN 0.64, though the types leave it out.
      const scroller = scrollRef.current as (ScrollView & { getInnerViewRef?: () => unknown }) | null;
      const content = measurable(scroller?.getInnerViewRef?.());
      if (!content) {
        scrollBy(limit, viewportY);
        return;
      }
      content.measureInWindow((_cx, contentY, _cw, contentHeight) => {
        input.measureInWindow((_x, y) => {
          if (y >= contentY && y < contentY + contentHeight) scrollBy(limit, viewportY);
        });
      });
    });
  }, []);

  /** How far the frame reaches under the keyboard, which is how far to lift it. */
  const measureLift = useCallback((event?: KeyboardEvent) => {
    const frame = measurable(frameRef.current);
    if (!frame) return;
    const top = keyboardTop.current;
    frame.measureInWindow((_x, y, _width, height) => {
      // The frame's own box: the lift is padding inside it, so it stays put.
      const next = top === null ? 0 : Math.max(0, Math.round(y + height - top));
      if (next === liftRef.current) return;
      liftRef.current = next;
      followKeyboard(event);
      setLift(next);
    });
  }, []);

  useEffect(() => {
    const ios = Platform.OS === 'ios';
    let watch: ReturnType<typeof setInterval> | null = null;
    const stopWatching = () => {
      if (watch) clearInterval(watch);
      watch = null;
    };
    /** Which showing of the keyboard a measurement belongs to, so a late one is dropped. */
    let showing = 0;
    const shown = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (event) => {
      if (activeRef.current && !activeRef.current()) return;
      const { height, screenY } = event.endCoordinates;
      const thisShowing = ++showing;
      // Into measureInWindow's terms, where every field and frame is measured.
      const node =
        measurable(frameRef.current) ??
        measurable(viewportRef.current) ??
        measurable(scrollRef.current) ??
        focusedInput();
      windowOffset(node, (offset) => {
        if (thisShowing !== showing) return;
        keyboardTop.current = screenY > 0 ? screenY - offset : Dimensions.get('window').height - height;
        shownAt.current = screenY > 0 ? { foot: screenY + height, offset } : null;
        if (lifts) measureLift(event);
      });
      rememberKeyboardHeight(height);
      if (!lifts) setRoom(height);
      // Once the room is laid out, so the scroll can reach it; on iOS, once
      // the keyboard has finished rising.
      setTimeout(reveal, ios ? Math.max(event.duration ?? 0, 120) + 20 : 140);
      // Moving to another field leaves the keyboard up, so no event says so.
      // Fields that call onFocus say it at once; for a screen's own TextInput,
      // this notices within a beat, for as long as the keyboard is up.
      if (lifts && !watch) {
        let current = focusedInput();
        watch = setInterval(() => {
          const next = focusedInput();
          if (next && next !== current) setTimeout(reveal, 0);
          current = next;
        }, 200);
      }
    });
    const hidden = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', (event) => {
      showing++;
      stopWatching();
      keyboardTop.current = null;
      shownAt.current = null;
      setRoom(0);
      if (lifts && liftRef.current !== 0) {
        liftRef.current = 0;
        followKeyboard(event);
        setLift(0);
      }
    });
    return () => {
      stopWatching();
      shown.remove();
      hidden.remove();
    };
  }, [reveal, measureLift, lifts]);

  const onFocus = useCallback(
    (event?: { currentTarget?: unknown; target?: unknown }) => {
      const target = measurable(event?.currentTarget) ?? measurable(event?.target);
      if (target) lastFocused.current = target;
      // A field tapped while the keyboard is already up gets no keyboard event.
      setTimeout(reveal, 60);
    },
    [reveal],
  );

  /** A note growing a line as it is typed: keep its end in view. */
  const onGrow = useCallback(() => {
    if (keyboardTop.current !== null) setTimeout(reveal, 0);
  }, [reveal]);

  /**
   * The frame moved or changed size: on Android the system may resize the
   * window after the keyboard event, and then the lift it measured is too much.
   */
  const onFrameLayout = useCallback(() => {
    if (keyboardTop.current !== null) measureLift();
  }, [measureLift]);

  /**
   * The scrolling part changed size with the keyboard up: it has just been
   * lifted. Only now can the form scroll as far as it has to. The reveal timed
   * from the keyboard's event could come before this, and the Notes on a new
   * event, last on the form, stayed behind the button until a letter was typed.
   */
  const onViewportLayout = useCallback(() => {
    if (keyboardTop.current !== null) setTimeout(reveal, 0);
  }, [reveal]);

  /**
   * Android: the keyboard has become this tall while it is up, the number pad
   * giving way to letters or the emoji to a search. `bar` is the navigation bar
   * it covers. No keyboard event says so (see AndroidKeyboardHeight), and the
   * button at the foot of a form stayed where the shorter one had left it.
   */
  const onKeyboardHeight = useCallback(
    (height: number, bar: number) => {
      rememberKeyboardHeight(height - bar);
      const at = shownAt.current;
      if (!at || keyboardTop.current === null) return;
      const top = at.foot + bar - height - at.offset;
      // Whole points against parts of one: the same height, said twice.
      if (Math.abs(top - keyboardTop.current) < 1.5) return;
      keyboardTop.current = top;
      if (lifts) measureLift();
      setTimeout(reveal, 140);
    },
    [lifts, measureLift, reveal],
  );

  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = event.nativeEvent.contentOffset.y;
  }, []);

  return {
    scrollRef,
    viewportRef,
    frameRef,
    onScroll,
    scrollEventThrottle: 16,
    onFocus,
    onGrow,
    onFrameLayout,
    onViewportLayout,
    onKeyboardHeight,
    room,
    lift,
  };
}
