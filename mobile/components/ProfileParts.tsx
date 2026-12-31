import { type ReactNode } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { CameraIcon, UsersIcon, type LucideIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import * as Linking from 'expo-linking';
import { FormCard } from '@/components/Form';
import { PersonFace } from '@/components/PersonFace';
import { RemoteImage } from '@/components/RemoteImage';
import { useTheme } from '@/src/hooks';
import {
  COVER_ASPECT,
  mutualConnectionsLine,
  profileStatsLine,
  type ProfileStats,
} from '@/src/api';
import { profileActionMessage, type ProfileAction } from '@/src/lib/profile-media';
import { toast } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

// Every icon drawn here. One left out renders without its colour rather than
// failing, and nobody traces a grey icon back to this list.
for (const Icon of [CameraIcon, UsersIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * The pieces "Your profile" and somebody else's profile are both made of.
 *
 * One set, so the page you see of yourself is the page a visitor sees — the
 * owner's screen only adds the edit controls on top.
 */

/**
 * The banner across the top, at the cover's own shape.
 *
 * Drawn at COVER_ASPECT because that is the shape the photo was cropped to on
 * the way up: any other height would crop the framing somebody chose all over
 * again. A fallback of their own work is blurred and faded, so it reads as
 * texture rather than as a cover they picked.
 */
export function ProfileCover({
  banner,
  width,
  edit,
}: {
  banner: { url: string; blurred: boolean } | null;
  width: number;
  edit?: { label: string; busy: boolean; onPress: () => void };
}) {
  const height = Math.round(width / COVER_ASPECT);
  return (
    <View className="bg-primary/10" style={{ width, height }}>
      {banner &&
        (banner.blurred ? (
          <RemoteImage
            source={{ uri: banner.url }}
            style={{ width, height, opacity: 0.5 }}
            contentFit="cover"
            blurRadius={3}
          />
        ) : (
          <RemoteImage
            source={{ uri: banner.url }}
            style={{ width, height }}
            contentFit="cover"
            accessibilityIgnoresInvertColors
          />
        ))}
      {edit && (
        <Pressable
          onPress={edit.onPress}
          disabled={edit.busy}
          accessibilityRole="button"
          accessibilityLabel={edit.label}
          accessibilityState={{ busy: edit.busy, disabled: edit.busy }}
          // The chip is about 32pt tall; the slop takes its target to 44.
          hitSlop={6}
          className="absolute right-3 bottom-3 rounded-full bg-background/90 px-3 py-2 flex-row items-center gap-1.5 active:opacity-60"
        >
          <CameraIcon size={14} className="text-foreground" />
          <Text className="text-foreground text-meta font-semibold">
            {edit.busy ? 'Uploading…' : edit.label}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/** The ring round the profile photo, in the page's own background. */
const RING = 4;

/**
 * The profile photo, ringed in the page's own background so it reads as
 * cut out of the cover it overlaps.
 */
export function ProfileAvatar({
  url,
  name,
  size,
  onEdit,
  busy = false,
}: {
  url: string | null;
  name: string;
  size: number;
  onEdit?: () => void;
  busy?: boolean;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;

  return (
    <View style={{ width: size, height: size }}>
      {/* Opaque underneath: the initials tint is translucent, and without a
          solid base the cover would show through the circle. */}
      <View
        className="bg-background overflow-hidden"
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          borderWidth: RING,
          borderColor: palette.background,
        }}
      >
        <PersonFace name={name} url={url} size={size - RING * 2} />
      </View>
      {onEdit && (
        <Pressable
          onPress={onEdit}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Change profile photo"
          accessibilityState={{ busy, disabled: busy }}
          hitSlop={6}
          className="absolute bottom-0 right-0 rounded-full bg-action items-center justify-center active:opacity-60"
          style={{ width: 36, height: 36, borderWidth: 3, borderColor: palette.background }}
        >
          {busy ? (
            <ActivityIndicator size="small" color={palette.actionForeground} />
          ) : (
            <CameraIcon size={15} className="text-action-foreground" />
          )}
        </Pressable>
      )}
    </View>
  );
}

/**
 * "12 connections · 4 jobs done", and the mutual count under it.
 *
 * Plain text, the mutual line included: it is a count, not a list, and a
 * tappable number that opens nobody would be a promise it cannot keep.
 * Nothing at all when the stats are unknown — an older API, or your own page
 * failing to load — rather than a row of zeros that would be untrue.
 */
export function ProfileStatsLine({
  stats,
  mutual = 0,
  className = '',
}: {
  stats: ProfileStats | null;
  mutual?: number;
  className?: string;
}) {
  if (!stats) return null;
  const mutualLine = mutualConnectionsLine(mutual);
  return (
    <View className={`gap-1 ${className}`}>
      <Text className="text-foreground text-meta font-semibold">{profileStatsLine(stats)}</Text>
      {mutualLine && (
        <View className="flex-row items-center gap-1.5">
          <UsersIcon size={13} className="text-muted-foreground" />
          <Text className="text-muted-foreground text-meta">{mutualLine}</Text>
        </View>
      )}
    </View>
  );
}

export interface ProfileDetailRow {
  /** Register it in the calling screen's cssInterop list: it is drawn by class. */
  icon: LucideIcon;
  text: string;
  sub?: string;
  tone?: 'default' | 'success' | 'link';
  onPress?: () => void;
  trailing?: ReactNode;
  accessibilityLabel?: string;
}

const TONE_TEXT = {
  default: 'text-foreground',
  success: 'text-success',
  link: 'text-primary',
} as const;

const TONE_ICON = {
  default: 'text-muted-foreground',
  success: 'text-success',
  link: 'text-primary',
} as const;

/**
 * Opens somebody's website, with the https:// they may have left out. The
 * address is as they typed it, so the phone may have nothing to open it with.
 */
export function openWebsite(site: string) {
  Linking.openURL(/^https?:\/\//i.test(site) ? site : `https://${site}`).catch(() =>
    toast({
      text: 'Couldn’t open that website',
      icon: 'failed',
      action: { label: 'Try again', onPress: () => openWebsite(site) },
    }),
  );
}

/**
 * A profile action that failed, in one line for a toast: `title` and the
 * reason, or the reason alone when it already says what failed.
 */
export function profileFailure(title: string, err: unknown, action: ProfileAction): string {
  const why = profileActionMessage(err, action);
  return why.startsWith("Couldn't") ? why : `${title}. ${why}`;
}

/**
 * The facts about somebody, one row each, only the rows that apply.
 *
 * A card of rows on your own About, where some of them have something to
 * press. `plain` on a visitor's view of a profile: the same rows with no card
 * and no rules, because there they are a few lines to read on the way to the
 * work, and a card would give them the weight of something to act on.
 *
 * It carries no title of its own; the screen it sits on gives it one.
 */
export function ProfileDetails({ rows, plain = false }: { rows: ProfileDetailRow[]; plain?: boolean }) {
  if (rows.length === 0) return null;
  const Frame = plain ? View : FormCard;
  return (
    <Frame>
      {rows.map((row, i) => {
        const tone = row.tone ?? 'default';
        const Icon = row.icon;
        const body = (
          <>
            <Icon size={plain ? 16 : 20} className={TONE_ICON[tone]} />
            <View className="flex-1 min-w-0">
              <Text
                className={`text-body ${TONE_TEXT[tone]} ${tone === 'success' ? 'font-semibold' : ''}`}
                numberOfLines={1}
              >
                {row.text}
              </Text>
              {row.sub ? (
                <Text className="text-muted-foreground text-meta">{row.sub}</Text>
              ) : null}
            </View>
          </>
        );
        const rowClass = plain
          ? 'min-h-8 flex-row items-center gap-3'
          : `min-h-[52px] flex-row items-center gap-3 px-4 ${i > 0 ? 'border-t border-border/40' : ''}`;
        // The row's height is inside, on what is pressed, so a link in a card
        // is as tall to the finger as its row.
        const bodyClass = `flex-1 min-w-0 self-stretch flex-row items-center gap-3 ${plain ? '' : 'py-2'}`;
        // The trailing action sits beside the row, not inside it: a button
        // nested in a pressable row is one accessibility element on iOS and
        // could never be reached on its own.
        return (
          <View key={`${row.text}-${i}`} className={rowClass}>
            {row.onPress ? (
              <Pressable
                onPress={row.onPress}
                // A plain row is 28 to look at, and 44 to touch.
                hitSlop={plain ? { top: 8, bottom: 8 } : undefined}
                accessibilityRole="link"
                accessibilityLabel={row.accessibilityLabel ?? row.text}
                className={`${bodyClass} active:opacity-60`}
              >
                {body}
              </Pressable>
            ) : (
              <View className={bodyClass}>{body}</View>
            )}
            {row.trailing}
          </View>
        );
      })}
    </Frame>
  );
}
