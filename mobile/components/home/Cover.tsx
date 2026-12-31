import { useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ArrowUpRightIcon,
  ImagePlusIcon,
  MessageCircleIcon,
  NavigationIcon,
  PlusIcon,
  RotateCwIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CoverBar, GlassButton } from '@/components/home/CoverBar';
import { firstName, useCoverPhoto, useCrew, useEventWorkspace, type CrewMember } from '@/components/home/useHomeDay';
import { PersonFace } from '@/components/PersonFace';
import { RemoteImage } from '@/components/RemoteImage';
import { useWorkspaceAlbums } from '@/components/WorkspaceCover';
import { Skeleton } from '@/components/Skeleton';
import { useAlbumCover, useCreateGroupChat, useOpenDirectChat } from '@/src/hooks';
import {
  chatApi,
  displaySourceAtLeast,
  longEdgeToCover,
  type AlbumCover,
  type Conversation,
  type ScheduleEvent,
} from '@/src/api';
import { eventTypeLabel, formatTime } from '@/src/lib/calendar';
import { coverFigure, coverLine, coverTitle, type HomeDay } from '@/src/lib/home-day';
import { toastError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

/*
 * The cover's colours, the same in both themes: it is a photograph with white
 * words on it, or one flat ground standing in for a photograph.
 */
/** Under a photograph that is still arriving, and what is pulled into view above it. */
export const COVER_DARK = PALETTES.dark.card;
/** With no photograph: the brand's clay at its darkest, 6:1 under white. */
const COVER_GROUND = PALETTES.light.actionSoftForeground;
const FIGURE = PALETTES.dark.actionSoftForeground;
const SUB = PALETTES.dark.foreground;

/**
 * Darker at the top for the clock and the bar, clear through the middle where
 * the picture is, and dark behind the words.
 *
 * The lower stops follow the words, however tall those turn out: as shares of
 * the height they slipped below a two-line title on a short phone. Over a
 * plain white photograph the words keep 6.5:1 and the clock 3:1.
 */
const SHADE = [
  'rgba(13, 11, 10, 0.5)',
  'rgba(13, 11, 10, 0.44)',
  'rgba(13, 11, 10, 0)',
  'rgba(13, 11, 10, 0)',
  'rgba(13, 11, 10, 0.66)',
  'rgba(13, 11, 10, 0.88)',
] as const;

function shadeStops(height: number, top: number, wordsAt: number) {
  const at = (y: number) => Math.min(1, Math.max(0, y / height));
  const dark = at(wordsAt);
  const clear = at(wordsAt - 90);
  const barEnds = Math.min(at(top + 78), clear);
  return [0, Math.min(at(top), barEnds), barEnds, clear, dark, 1] as const;
}

/** The bar's height under the clock, and the space under the buttons. */
const BAR = 52;
const FOOT = 20;

/** Large text has room to grow, not to double: the photograph is the point. */
const GROW = 1.3;

/** A little over half the screen, and never more than the drawing. */
export function useCoverHeight(): number {
  const { height } = useWindowDimensions();
  return Math.max(340, Math.min(456, Math.round(height * 0.54)));
}

/**
 * The top of Home: the one thing your day is about, over a photograph of it.
 *
 * What it says follows the clock (src/lib/home-day.ts): when the shoot
 * starts, that it is on, that it is done and wants its photos, or that
 * nothing is on and what comes next.
 */
export function Cover({
  day,
  now,
  loading,
  failed,
  onRetry,
}: {
  day: HomeDay<ScheduleEvent>;
  now: Date;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
}) {
  const insets = useSafeAreaInsets();
  const height = useCoverHeight();
  // Where the words begin: what the shading and the big figure stop at.
  // Until they are measured, a title on two lines.
  const [wordsHeight, setWordsHeight] = useState(176);
  const wordsAt = height - FOOT - wordsHeight;
  const settled = !loading && !failed;
  const event = settled && day.kind !== 'free' ? day.event : null;
  const photo = useCoverPhoto(event);
  const ground = settled && photo === null;

  return (
    <View style={{ height, backgroundColor: ground ? COVER_GROUND : COVER_DARK }} className="overflow-hidden">
      {settled && photo ? (
        // Keyed by album: another job's picture fades in, not over.
        <CoverPhoto key={photo.albumId} albumId={photo.albumId} thumb={photo.thumb} height={height} />
      ) : null}
      {ground ? <Figure text={coverFigure(day, now)} from={insets.top + BAR} to={wordsAt} /> : null}
      {settled && photo ? (
        <LinearGradient
          pointerEvents="none"
          colors={SHADE}
          locations={shadeStops(height, insets.top, wordsAt)}
          style={StyleSheet.absoluteFill}
        />
      ) : null}

      {failed ? (
        <Words kick="Couldn’t load your schedule" title="Check your connection" onHeight={setWordsHeight}>
          <CoverAction icon={RotateCwIcon} label="Try again" onPress={onRetry} />
        </Words>
      ) : loading ? (
        <View className="absolute left-5 right-5 bottom-5 opacity-20" accessible accessibilityLabel="Loading your day">
          <Skeleton style={{ width: 150, height: 14 }} />
          <Skeleton style={{ width: 250, height: 26, marginTop: 10 }} />
          <Skeleton style={{ width: 180, height: 14, marginTop: 10 }} />
          <Skeleton className="rounded-full" style={{ width: 132, height: 44, marginTop: 18 }} />
        </View>
      ) : (
        <Day day={day} now={now} photoFrom={photo?.from ?? null} onHeight={setWordsHeight} />
      )}

      <View style={{ position: 'absolute', left: 0, right: 0, top: insets.top + 4 }}>
        <CoverBar />
      </View>
    </View>
  );
}

/** The words for the day, and what to do about it. */
function Day({
  day,
  now,
  photoFrom,
  onHeight,
}: {
  day: HomeDay<ScheduleEvent>;
  now: Date;
  photoFrom: string | null;
  onHeight: (height: number) => void;
}) {
  const event = day.kind === 'free' ? day.next : day.event;
  const crew = useCrew(day.kind === 'free' ? null : day.event);
  const workspace = useEventWorkspace(day.kind === 'free' ? null : day.event);
  const place = event?.location?.trim() || null;
  // A guest writes to whoever invited them. The other guests may be strangers,
  // and a group is only for people you are connected with.
  const writeTo = event?.is_owner === false ? crew.filter((person) => person.id === event.user_id) : crew;

  const sub =
    day.kind === 'free'
      ? photoFrom
        ? `Your photo from ${photoFrom}`
        : event
          ? [formatTime(event.event_time), place].filter(Boolean).join(' · ') || eventTypeLabel(event)
          : 'Add a shoot and it shows up here'
      : place || workspace?.name || (workspace === undefined ? '' : 'No place added yet');

  return (
    <Words
      kick={coverLine(day, now)}
      title={coverTitle(day, now)}
      sub={sub}
      onPress={event ? () => router.push(`/schedule/${event.id}`) : undefined}
      onHeight={onHeight}
    >
      {day.kind === 'free' ? (
        <CoverAction icon={PlusIcon} label="Add a shoot" onPress={() => router.push('/schedule/create')} />
      ) : day.kind === 'wrap' ? (
        <AddPhotosAction event={day.event} />
      ) : place ? (
        <CoverAction
          icon={NavigationIcon}
          label="Directions"
          accessibilityLabel={`Directions to ${place}`}
          onPress={() => void openDirections(place)}
        />
      ) : (
        <CoverAction
          icon={ArrowUpRightIcon}
          label="Open"
          accessibilityLabel={`Open ${day.event.title}`}
          onPress={() => router.push(`/schedule/${day.event.id}`)}
        />
      )}
      {writeTo.length > 0 && day.kind !== 'free' ? <MessageCrew crew={writeTo} title={day.event.title} /> : null}
      <View className="flex-1" />
      {crew.length > 0 ? <CrewFaces crew={crew} /> : null}
    </Words>
  );
}

function Words({
  kick,
  title,
  sub,
  onPress,
  onHeight,
  children,
}: {
  kick: string;
  title: string;
  sub?: string;
  onPress?: () => void;
  onHeight: (height: number) => void;
  children: React.ReactNode;
}) {
  const text = (
    <>
      <Text maxFontSizeMultiplier={GROW} className="text-body font-semibold text-white">
        {kick}
      </Text>
      <Text
        maxFontSizeMultiplier={GROW}
        numberOfLines={2}
        className="text-display font-bold text-white mt-[3px] mb-1"
        style={{ letterSpacing: -0.7 }}
      >
        {title}
      </Text>
      {sub ? (
        <Text maxFontSizeMultiplier={GROW} numberOfLines={1} className="text-body" style={{ color: SUB }}>
          {sub}
        </Text>
      ) : null}
    </>
  );
  return (
    <>
      {/* The whole picture opens the event; the words read it out. */}
      {onPress ? (
        <Pressable
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={[kick, title, sub].filter(Boolean).join('. ')}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View
        pointerEvents="box-none"
        className="absolute left-5 right-5"
        style={{ bottom: FOOT }}
        onLayout={(e) => onHeight(Math.round(e.nativeEvent.layout.height))}
      >
        <View
          pointerEvents="none"
          accessible={!onPress}
          accessibilityRole={onPress ? undefined : 'header'}
          accessibilityElementsHidden={!!onPress}
          importantForAccessibility={onPress ? 'no-hide-descendants' : 'yes'}
        >
          {text}
        </View>
        <View pointerEvents="box-none" className="flex-row items-center gap-2 mt-4">
          {children}
        </View>
      </View>
    </>
  );
}

/** The one thing to do now: white, so it is the first thing after the title. */
function CoverAction({
  icon: Icon,
  label,
  accessibilityLabel,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      className="min-h-11 px-[18px] rounded-full bg-white flex-row items-center justify-center gap-2 active:opacity-60"
    >
      <Icon size={18} color={COVER_DARK} />
      <Text maxFontSizeMultiplier={GROW} className="text-body font-semibold" style={{ color: COVER_DARK }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Into the job's own album, or a new one when it has none yet. */
function AddPhotosAction({ event }: { event: ScheduleEvent }) {
  const open = useAddPhotos(event);
  return <CoverAction icon={ImagePlusIcon} label="Add photos" onPress={open} />;
}

/** Where a shoot's photos go: its album, or a new one in its workspace. */
export function useAddPhotos(event: ScheduleEvent): () => void {
  const workspace = useEventWorkspace(event);
  const albums = useWorkspaceAlbums(workspace ?? undefined);
  return () => {
    // Its workspace is not known yet, or could not be fetched: the event says
    // what it is itself. Counted as none, the photos went into a new album
    // that had nothing to do with the job.
    if (!workspace && event.workspace_id) router.push(`/schedule/${event.id}`);
    // Several albums is a choice only you can make: the job lists them.
    else if (albums.length === 1) router.push(`/albums/${albums[0].id}`);
    else if (workspace && workspace.album_count > 0) router.push(`/workspaces/${workspace.id}`);
    else if (workspace) router.push({ pathname: '/albums/create', params: { workspaceId: workspace.id } });
    else router.push('/albums/create');
  };
}

function CoverPhoto({ albumId, thumb, height }: { albumId: string; thumb: string; height: number }) {
  const { width, scale } = useWindowDimensions();
  const cover = useAlbumCover(albumId);
  const [broken, setBroken] = useState(false);
  const large = cover && !broken ? largeEnough(cover, width * scale, height * scale) : null;
  return (
    <RemoteImage
      source={{ uri: large ?? thumb }}
      // The card's picture first, softly, and the sharp one over it.
      placeholder={large ? { uri: thumb } : undefined}
      placeholderContentFit="cover"
      contentFit="cover"
      // Heads are in the upper half of a portrait, and this box is nearly square.
      contentPosition={{ left: '50%', top: '38%' }}
      transition={200}
      // A signed link that has run out: the card's picture is on the phone.
      onError={() => setBroken(true)}
      recyclingKey={albumId}
      style={StyleSheet.absoluteFill}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}

function largeEnough(cover: AlbumCover, boxWidth: number, boxHeight: number): string | null {
  return displaySourceAtLeast(cover, longEdgeToCover(cover, boxWidth, boxHeight)) ?? cover.url;
}

/**
 * The hour or the day, as large as the cover holds: a new job often has no
 * picture, and then when it is is the best picture there is.
 */
function Figure({ text, from, to }: { text: string; from: number; to: number }) {
  const { width } = useWindowDimensions();
  // Between the bar and the words. "10:30" is wider than "3:00", and the
  // figures themselves are three quarters of the size they are set at.
  const room = to - from - 18;
  const size = Math.round(Math.min(148, (width - 28) / (text.length * 0.56), room / 0.75));
  if (size < 56) return null;
  return (
    <Text
      allowFontScaling={false}
      numberOfLines={1}
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={{
        position: 'absolute',
        left: 14,
        top: Math.round(from + (to - from - size) / 2 - size * 0.04),
        fontSize: size,
        lineHeight: size,
        fontWeight: '700',
        letterSpacing: -size * 0.065,
        // The tightening is taken off the box too, and clips the last figure.
        paddingRight: Math.ceil(size * 0.1),
        color: FIGURE,
        fontVariant: ['tabular-nums'],
      }}
    >
      {text}
    </Text>
  );
}

/** Who is coming, on the right of the buttons. */
function CrewFaces({ crew }: { crew: CrewMember[] }) {
  const shown = crew.length > 3 ? crew.slice(0, 2) : crew;
  const more = crew.length - shown.length;
  return (
    <View
      className="flex-row"
      accessible
      accessibilityLabel={`${crew.map((person) => firstName(person.name)).join(', ')} ${crew.length === 1 ? 'is' : 'are'} coming`}
    >
      {shown.map((person, i) => (
        <View
          key={person.id}
          className="rounded-full bg-card border-2"
          style={{ borderColor: COVER_DARK, marginLeft: i ? -10 : 0 }}
        >
          <PersonFace name={person.name} url={person.url} size={30} />
        </View>
      ))}
      {more > 0 ? (
        <View
          className="h-[34px] min-w-[34px] px-1.5 rounded-full bg-white border-2 items-center justify-center"
          style={{ borderColor: COVER_DARK, marginLeft: -10 }}
        >
          <Text maxFontSizeMultiplier={1.2} className="text-meta font-bold" style={{ color: COVER_DARK }}>
            +{more}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * The group with this name and exactly these people in it, or null.
 *
 * The name alone is not enough: a workspace's own chat, or last year's, can be
 * called the same thing with other people reading it. Asked for by name, so a
 * long chat list is searched to its end, and a search that fails is an error
 * rather than a "no" that would make a second group.
 */
async function findGroup(title: string, crew: CrewMember[]): Promise<Conversation | null> {
  const name = title.trim();
  const { data: chats } = await chatApi.conversations(name);
  const candidates = chats.filter(
    (chat) => chat.isGroup && chat.title === name && chat.participantCount === crew.length + 1,
  );
  for (const chat of candidates) {
    const { data: people } = await chatApi.participants(chat.id);
    if (crew.every((person) => people.some((p) => p.id === person.id))) return chat;
  }
  return null;
}

/**
 * Writes to whoever is coming. One person is their own chat. For several it
 * is the group with the event's name and exactly these people, made the
 * first time — asked first, because everybody in it is told.
 */
function MessageCrew({ crew, title }: { crew: CrewMember[]; title: string }) {
  const direct = useOpenDirectChat();
  const group = useCreateGroupChat();
  const find = useMutation({ mutationFn: () => findGroup(title, crew) });
  const busy = direct.isPending || group.isPending || find.isPending;
  const names = crew.map((person) => firstName(person.name));
  const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  const open = (chat: { id: string }) => router.push(`/chat/${chat.id}`);

  const press = () => {
    if (crew.length === 1) {
      direct.mutate(crew[0].id, {
        onSuccess: open,
        onError: (error) => toastError('Couldn’t open the chat', error, press),
      });
      return;
    }
    find.mutate(undefined, {
      onSuccess: (existing) => (existing ? open(existing) : offer()),
      onError: (error) => toastError('Couldn’t open the chat', error, press),
    });
  };
  const offer = () =>
    Alert.alert(`Start a chat with ${who}?`, `A group called “${title}”.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Start chat',
        onPress: () =>
          group.mutate(
            { title, memberIds: crew.map((person) => person.id) },
            { onSuccess: open, onError: (error) => toastError('Couldn’t start the chat', error) },
          ),
      },
    ]);

  return <GlassButton icon={MessageCircleIcon} label={`Message ${who}`} onPress={press} disabled={busy} />;
}

async function openDirections(place: string): Promise<void> {
  try {
    await Linking.openURL(
      `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place)}`,
    );
  } catch (error) {
    toastError('Couldn’t open the map', error);
  }
}
