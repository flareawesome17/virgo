import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  FlatList,
  Modal,
  PixelRatio,
  Platform,
  Pressable,
  StatusBar,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useWindowInsets } from '@/src/lib/window-insets';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { Share2Icon, ShareIcon, XIcon } from 'lucide-react-native';
import { RemoteImage } from '@/components/RemoteImage';
import { ShowcaseFilm } from '@/components/ShowcaseFilm';
import { naturalAspect } from '@/components/ShowcaseMedia';
import { pieceSource, type ShowcasePiece } from '@/src/api';

/** Each platform's own picture for "share", as on the card. */
const ShareGlyph = Platform.OS === 'ios' ? ShareIcon : Share2Icon;

const SPRING = { damping: 22, stiffness: 220 };
const MAX_SCALE = 4;
/** Vertical travel that commits to closing. Below it, the photo springs back. */
const DISMISS_AT = 130;
/** How far a finger may travel and still be tapping, in points. */
const TAP_SLOP = 12;
/** What a double tap zooms to. */
const DOUBLE_TAP_SCALE = 2.4;

/**
 * Where a zoomed photo is, on the UI thread, for whatever draws beside it (the
 * little map of what is in view). Handed to the page being looked at only.
 */
export interface ZoomLive {
  scale: SharedValue<number>;
  x: SharedValue<number>;
  y: SharedValue<number>;
}

/** The shared values a ZoomLive needs, made once by the screen that draws the map. */
export function useZoomLive(): ZoomLive {
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  return useMemo(() => ({ scale, x, y }), [scale, x, y]);
}

/**
 * A picture, zoomable: pinch from between the fingers, double tap on a spot,
 * pan while zoomed, and drag down (or up) to close.
 *
 * The one zoom every full-screen photo uses — a showcase's pieces here, a
 * chat's photos on their own screen — so a photo behaves the same wherever it
 * is opened. The gestures are the album viewer's, and so are its lessons:
 *
 * - The pans exist only when they have work to do (`enabled`, from state). On
 *   iOS a pan inside a paging list stops the list scrolling the moment it
 *   begins, so an always-on zoom pan meant the photos could not be swiped
 *   between at all.
 * - The drag that closes takes one finger, so the second finger of a pinch is
 *   not somebody dragging the photo away.
 * - A tap has a distance limit, so a flick is not also a tap.
 *
 * `onZoomChange` is told the scale it settles at: 1 when it is back to fit.
 */
export function ZoomableFrame({
  width,
  height,
  onZoomChange,
  onDismiss,
  live,
  children,
}: {
  width: number;
  height: number;
  onZoomChange: (scale: number) => void;
  onDismiss: () => void;
  /** Mirrored here while this is the page in view. */
  live?: ZoomLive;
  children: ReactNode;
}) {
  const scale = useSharedValue(1);
  const startScale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const focalX = useSharedValue(0);
  const focalY = useSharedValue(0);
  const dismissY = useSharedValue(0);
  const [isZoomed, setIsZoomed] = useState(false);

  const report = (to: number) => {
    setIsZoomed(to > 1.01);
    onZoomChange(to);
  };

  useAnimatedReaction(
    () => [scale.value, x.value, y.value] as const,
    ([s, nx, ny]) => {
      if (!live) return;
      live.scale.value = s;
      live.x.value = nx;
      live.y.value = ny;
    },
    [live],
  );

  const reset = () => {
    'worklet';
    scale.value = withSpring(1, SPRING);
    x.value = withSpring(0, SPRING);
    y.value = withSpring(0, SPRING);
  };

  /** The point that was under the fingers stays under them as it grows. */
  const pinch = Gesture.Pinch()
    .onStart((event) => {
      startScale.value = scale.value;
      startX.value = x.value;
      startY.value = y.value;
      focalX.value = event.focalX;
      focalY.value = event.focalY;
    })
    .onUpdate((event) => {
      const next = Math.max(0.8, Math.min(MAX_SCALE * 1.15, startScale.value * event.scale));
      const ratio = next / startScale.value;
      const cx = width / 2;
      const cy = height / 2;
      const maxX = Math.max((width * (next - 1)) / 2, 0);
      const maxY = Math.max((height * (next - 1)) / 2, 0);
      const nextX = event.focalX - cx - ratio * (focalX.value - cx - startX.value);
      const nextY = event.focalY - cy - ratio * (focalY.value - cy - startY.value);
      scale.value = next;
      x.value = Math.max(-maxX, Math.min(maxX, nextX));
      y.value = Math.max(-maxY, Math.min(maxY, nextY));
    })
    .onEnd(() => {
      if (scale.value < 1.05) {
        reset();
        runOnJS(report)(1);
        return;
      }
      if (scale.value > MAX_SCALE) {
        const maxX = (width * (MAX_SCALE - 1)) / 2;
        const maxY = (height * (MAX_SCALE - 1)) / 2;
        scale.value = withSpring(MAX_SCALE, SPRING);
        x.value = withSpring(Math.max(-maxX, Math.min(maxX, x.value)), SPRING);
        y.value = withSpring(Math.max(-maxY, Math.min(maxY, y.value)), SPRING);
      }
      runOnJS(report)(Math.min(scale.value, MAX_SCALE));
    });

  /** Only while zoomed. At rest, sideways drags belong to the pager. */
  const panZoomed = Gesture.Pan()
    .enabled(isZoomed)
    .minDistance(2)
    .onStart(() => {
      startX.value = x.value;
      startY.value = y.value;
    })
    .onUpdate((event) => {
      if (scale.value <= 1.01) return;
      const maxX = (width * (scale.value - 1)) / 2;
      const maxY = (height * (scale.value - 1)) / 2;
      x.value = Math.max(-maxX, Math.min(maxX, startX.value + event.translationX));
      y.value = Math.max(-maxY, Math.min(maxY, startY.value + event.translationY));
    });

  const dragToDismiss = Gesture.Pan()
    .enabled(!isZoomed)
    .maxPointers(1)
    .activeOffsetY([-14, 14])
    .failOffsetX([-18, 18])
    .onUpdate((event) => {
      if (scale.value > 1.01) return;
      dismissY.value = event.translationY;
    })
    .onEnd((event) => {
      if (scale.value > 1.01) return;
      if (Math.abs(event.translationY) > DISMISS_AT || Math.abs(event.velocityY) > 900) {
        const direction = event.translationY < 0 ? -1 : 1;
        dismissY.value = withTiming(direction * height, { duration: 200 });
        runOnJS(onDismiss)();
      } else {
        dismissY.value = withSpring(0, SPRING);
      }
    });

  /** Twice on a spot zooms in on that spot; twice again goes back to fit. */
  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .maxDistance(TAP_SLOP)
    .onEnd((event) => {
      if (scale.value > 1.01) {
        reset();
        runOnJS(report)(1);
        return;
      }
      const to = DOUBLE_TAP_SCALE;
      const maxX = (width * (to - 1)) / 2;
      const maxY = (height * (to - 1)) / 2;
      const dx = -(event.x - width / 2) * (to - 1);
      const dy = -(event.y - height / 2) * (to - 1);
      scale.value = withSpring(to, SPRING);
      x.value = withSpring(Math.max(-maxX, Math.min(maxX, dx)), SPRING);
      y.value = withSpring(Math.max(-maxY, Math.min(maxY, dy)), SPRING);
      runOnJS(report)(to);
    });

  const gesture = Gesture.Simultaneous(pinch, Gesture.Race(panZoomed, dragToDismiss), doubleTap);

  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: x.value },
      { translateY: y.value + dismissY.value },
      {
        scale:
          scale.value * interpolate(Math.abs(dismissY.value), [0, 260], [1, 0.82], 'clamp'),
      },
    ] as const,
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={{ width, height }} className="items-center justify-center">
        <Animated.View style={[{ width, height }, style]}>{children}</Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

/** "2.4×": how far in a zoomed photo is, over the foot of it. */
export function ZoomBadge({ scale, bottom }: { scale: number; bottom: number }) {
  return (
    <View
      pointerEvents="none"
      className="absolute left-0 right-0 items-center"
      style={{ bottom }}
    >
      <View className="px-3 py-1.5 rounded-xl" style={{ backgroundColor: 'rgba(255,255,255,0.16)' }}>
        <Text
          className="text-meta leading-[18px] font-semibold"
          style={{ color: '#FFFFFF', fontVariant: ['tabular-nums'] }}
          accessibilityLabel={`Zoomed ${Math.round(scale * 10) / 10} times`}
        >
          {Math.round(scale * 10) / 10}×
        </Text>
      </View>
    </View>
  );
}

/** How wide the little map of a zoomed photo is. */
const MAP_WIDTH = 56;

/**
 * A small copy of the photo with a frame round the part in view, so somebody
 * zoomed in on a face knows where in the picture they are. Decoration: a
 * screen reader has the zoom badge.
 */
function ZoomMap({
  uri,
  width,
  height,
  live,
  bottom,
}: {
  uri: string;
  width: number;
  height: number;
  live: ZoomLive;
  bottom: number;
}) {
  const mapHeight = Math.round((MAP_WIDTH * height) / Math.max(width, 1));
  const frame = useAnimatedStyle(() => {
    const s = Math.max(live.scale.value, 1);
    const w = MAP_WIDTH / s;
    const h = mapHeight / s;
    const left = MAP_WIDTH / 2 - (live.x.value / s) * (MAP_WIDTH / width) - w / 2;
    const top = mapHeight / 2 - (live.y.value / s) * (mapHeight / height) - h / 2;
    return { width: w, height: h, left, top };
  });
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="absolute left-4 overflow-hidden rounded-lg"
      style={{
        bottom,
        width: MAP_WIDTH,
        height: mapHeight,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.5)',
        backgroundColor: 'rgba(0,0,0,0.6)',
      }}
    >
      <RemoteImage source={{ uri }} style={{ width: '100%', height: '100%' }} contentFit="contain" />
      <Animated.View
        style={[{ position: 'absolute', borderWidth: 2, borderColor: '#FFFFFF', borderRadius: 3 }, frame]}
      />
    </View>
  );
}

/** One piece of a showcase, at the widest copy there is: this is where somebody looks closely. */
function ZoomablePiece({
  piece,
  width,
  height,
  live,
  onZoomChange,
  onDismiss,
}: {
  piece: ShowcasePiece;
  width: number;
  height: number;
  live?: ZoomLive;
  onZoomChange: (scale: number) => void;
  onDismiss: () => void;
}) {
  const uri = pieceSource(piece, Math.round(width * PixelRatio.get() * 2));
  return (
    <ZoomableFrame
      width={width}
      height={height}
      live={live}
      onZoomChange={onZoomChange}
      onDismiss={onDismiss}
    >
      <RemoteImage
        source={{ uri }}
        placeholder={uri !== piece.url ? { uri: piece.url } : undefined}
        placeholderContentFit="contain"
        style={{ width: '100%', height: '100%' }}
        contentFit="contain"
        transition={120}
        recyclingKey={piece.fileKey}
        accessibilityLabel="Photograph. Pinch or double tap to zoom."
      />
    </ZoomableFrame>
  );
}

/**
 * A showcase's pieces, full screen: swipe between them, pinch to look closer,
 * drag down or tap the cross to go back.
 *
 * Whoever opens it may say what the post is (its title, who made it, how it
 * was made) and that is written along the bottom. Without them the photograph
 * has the bottom to itself. There is no heart, thread or bookmark in here:
 * those belong to the card, and the viewer is only handed the pieces — and,
 * for a post with a public link, a way to share it.
 */
export function ShowcaseViewer({
  pieces,
  startIndex,
  visible,
  onClose,
  title,
  makerName,
  craftTags,
  onShare,
}: {
  pieces: ShowcasePiece[];
  startIndex: number;
  visible: boolean;
  onClose: () => void;
  /** The post's title, along the bottom. */
  title?: string | null;
  /** Who made it, under the title. */
  makerName?: string | null;
  /** How it was made. The first three are shown, after the maker's name. */
  craftTags?: string[] | null;
  /** Shares the post. No button without it: a post with no public link has nothing to share. */
  onShare?: () => void;
}) {
  const { width, height } = useWindowDimensions();
  // The window's: this covers the banners, which zero the top inset.
  const insets = useWindowInsets();
  const [index, setIndex] = useState(startIndex);
  /** How far in the photo in view is; 1 is the whole of it. */
  const [scale, setScale] = useState(1);
  const pager = useRef<FlatList<ShowcasePiece>>(null);
  const live = useZoomLive();
  const zoomed = scale > 1.01;

  useEffect(() => {
    if (!visible) return;
    setIndex(startIndex);
    setScale(1);
    // Opened on the piece that was tapped. initialScrollIndex alone is not
    // always honoured inside a Modal, which opened on the first piece while
    // the count said otherwise.
    const timer = setTimeout(
      () => pager.current?.scrollToOffset({ offset: startIndex * width, animated: false }),
      0,
    );
    return () => clearTimeout(timer);
  }, [visible, startIndex, width]);

  const onScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) =>
      setIndex(Math.round(e.nativeEvent.contentOffset.x / width)),
    [width],
  );

  const many = pieces.length > 1;
  const credit = [makerName, ...(craftTags ?? []).slice(0, 3)].filter(Boolean).join(' · ');
  const words = Boolean(title || credit);
  const current = pieces[index];
  const photo = current?.kind !== 'video';
  // A magnified photograph is being looked at closely, so everything written
  // over it steps aside, and how far in it is and where take its place. The
  // cross stays: it is the way out. A film has its own controls along the
  // bottom, and nothing is laid over those either.
  const chrome = !zoomed;
  const bottom = chrome && photo;
  const footRoom = Math.max(insets.bottom, 12) + 12;

  return (
    <Modal
      visible={visible}
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
      supportedOrientations={['portrait', 'landscape']}
    >
      <StatusBar barStyle="light-content" />
      {/* A Modal draws outside the app's gesture root, so it needs its own. */}
      <GestureHandlerRootView style={{ flex: 1, backgroundColor: '#000' }}>
        <FlatList
          ref={pager}
          data={pieces}
          extraData={index}
          keyExtractor={(piece) => piece.fileKey}
          horizontal
          pagingEnabled
          // While a photograph is magnified, a sideways drag pans it rather
          // than paging away from it.
          scrollEnabled={!zoomed}
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={Math.min(startIndex, Math.max(0, pieces.length - 1))}
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          onScroll={onScrollEnd}
          scrollEventThrottle={32}
          renderItem={({ item, index: i }) => {
            if (item.kind === 'video') {
              const aspect = naturalAspect(item);
              const w = Math.min(width, height * aspect);
              return (
                <View style={{ width, height }} className="items-center justify-center">
                  <ShowcaseFilm
                    piece={item}
                    width={w}
                    height={Math.round(w / aspect)}
                    active={visible && i === index}
                  />
                </View>
              );
            }
            return (
              <ZoomablePiece
                piece={item}
                width={width}
                height={height}
                live={i === index ? live : undefined}
                onZoomChange={setScale}
                onDismiss={onClose}
              />
            );
          }}
        />

        {chrome ? (
          <LinearGradient
            colors={['rgba(0,0,0,0.6)', 'rgba(0,0,0,0)']}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 76 }}
            pointerEvents="none"
          />
        ) : null}

        {chrome && many ? (
          <View
            className="absolute left-0 right-0 h-11 items-center justify-center"
            style={{ top: insets.top + 4 }}
            pointerEvents="none"
          >
            <Text className="text-body leading-5 font-semibold" style={{ color: '#FFFFFF' }}>
              {index + 1} of {pieces.length}
            </Text>
          </View>
        ) : null}

        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
          // A 40 pt disc in a 44 pt target.
          hitSlop={4}
          className="absolute w-10 h-10 rounded-full items-center justify-center active:opacity-60"
          style={{ top: insets.top + 6, left: 12, backgroundColor: 'rgba(20,16,13,0.55)' }}
        >
          <XIcon size={20} color="#FFFFFF" />
        </Pressable>

        {chrome && onShare ? (
          <Pressable
            onPress={onShare}
            accessibilityRole="button"
            accessibilityLabel="Share this post"
            hitSlop={4}
            className="absolute w-10 h-10 rounded-full items-center justify-center active:opacity-60"
            style={{ top: insets.top + 6, right: 12, backgroundColor: 'rgba(20,16,13,0.55)' }}
          >
            <ShareGlyph size={19} color="#FFFFFF" />
          </Pressable>
        ) : null}

        {zoomed && photo && current ? (
          <>
            <ZoomMap
              uri={current.url}
              width={width}
              height={height}
              live={live}
              bottom={footRoom + 20}
            />
            <ZoomBadge scale={scale} bottom={footRoom + 32} />
          </>
        ) : null}

        {bottom ? (
          <LinearGradient
            colors={
              words
                ? ['rgba(0,0,0,0)', 'rgba(0,0,0,0.8)', 'rgba(0,0,0,0.8)']
                : ['rgba(0,0,0,0)', 'rgba(0,0,0,0.5)', 'rgba(0,0,0,0.5)']
            }
            locations={[0, 0.45, 1]}
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              paddingTop: 60,
              paddingHorizontal: 20,
              paddingBottom: footRoom,
              gap: 12,
            }}
            pointerEvents="none"
          >
            {words ? (
              <View>
                {title ? (
                  <Text
                    className="text-body leading-5 font-semibold"
                    style={{ color: '#FFFFFF' }}
                    numberOfLines={2}
                  >
                    {title}
                  </Text>
                ) : null}
                {credit ? (
                  <Text
                    className="text-meta leading-[18px]"
                    style={{ color: 'rgba(255,255,255,0.7)' }}
                    numberOfLines={1}
                  >
                    {credit}
                  </Text>
                ) : null}
              </View>
            ) : null}
            {many ? (
              <View className="flex-row justify-center" style={{ gap: 5 }}>
                {pieces.map((piece, i) => (
                  <View
                    key={piece.fileKey}
                    style={{
                      width: i === index ? 16 : 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: i === index ? '#FFFFFF' : 'rgba(255,255,255,0.45)',
                    }}
                  />
                ))}
              </View>
            ) : null}
            {/* Said once on the screen, for whoever has not met the gesture:
                the cross is not the only way out. */}
            <Text
              className="text-meta leading-[18px] text-center"
              style={{ color: 'rgba(255,255,255,0.7)' }}
              importantForAccessibility="no"
              accessibilityElementsHidden
            >
              Swipe down to close
            </Text>
          </LinearGradient>
        ) : null}
      </GestureHandlerRootView>
    </Modal>
  );
}
