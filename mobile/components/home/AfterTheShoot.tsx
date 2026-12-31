import { useCallback } from 'react';
import { router } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import { CheckIcon, HandCoinsIcon, ImagePlusIcon, LinkIcon, type LucideIcon } from 'lucide-react-native';
import { Button } from '@/components/Button';
import { useAddPhotos } from '@/components/home/Cover';
import { HomeRow, LeadTile, Panel } from '@/components/home/HomePanel';
import { firstName, useEventWorkspace } from '@/components/home/useHomeDay';
import { recordBooking, recordTitle } from '@/components/home/WaitingOnYou';
import { SectionHeading } from '@/components/SectionHeading';
import { useAlbum, useAuth, useMoneySuggestions, useWorkspaceActivity } from '@/src/hooks';
import { albumShareApi, queryKeys, type MoneySuggestion, type ScheduleEvent } from '@/src/api';
import { startOf } from '@/src/lib/home-day';
import { plural } from '@/src/lib/workspaces';

/**
 * The booking a shoot was, when exactly one unrecorded booking is on its day:
 * with two that day, which one this is would be a guess about money.
 */
export function useShootBooking(event: ScheduleEvent | null): MoneySuggestion | null {
  const { user } = useAuth();
  const { suggestions } = useMoneySuggestions({ enabled: !!user?.id });
  if (!event) return null;
  const sameDay = suggestions.filter((s) => s.eventDate?.slice(0, 10) === event.event_date.slice(0, 10));
  return sameDay.length === 1 ? sameDay[0] : null;
}

/**
 * What a finished shoot still needs: its photos in, the link out, the money
 * written down. Each says where it stands, and ticks itself.
 *
 * Uploads are known by workspace and album, never by event. So the album is
 * always named, and with files in more than one of them the choice is yours:
 * a workspace can hold two clients' jobs, and one must not get the other's.
 */
export function AfterTheShoot({ event, booking }: { event: ScheduleEvent; booking: MoneySuggestion | null }) {
  const workspace = useEventWorkspace(event);
  const {
    data: activity,
    loadFailed: activityFailed,
    refetch: refetchActivity,
  } = useWorkspaceActivity(workspace?.id);
  const addPhotos = useAddPhotos(event);

  const started = startOf(event)?.getTime() ?? 0;
  const uploads = (activity?.data ?? []).filter(
    (item) => item.kind === 'upload' && item.album && new Date(item.created_at).getTime() >= started,
  );
  const added = uploads.reduce((sum, item) => sum + item.count, 0);
  const names = new Map(uploads.map((item) => [item.album.id, item.album.name]));
  const [albumId, albumName] = names.size === 1 ? [...names][0] : [undefined, undefined];
  const { data: album, isError: albumFailed, isPaused: albumPaused } = useAlbum(albumId);
  const mayShare = album?.my_access === 'owner' || album?.my_access === 'manage';
  const share = useQuery({
    queryKey: [...queryKeys.albums.all, 'share', albumId ?? ''],
    queryFn: async () => ({ link: await albumShareApi.get(albumId as string) }),
    enabled: !!albumId && mayShare,
  });

  // The album makes its links without telling the cache, and uploads finish
  // in the background: look again on the way back to Home.
  const { refetch: refetchShare } = share;
  useFocusEffect(
    useCallback(() => {
      if (workspace?.id) void refetchActivity();
      if (albumId && mayShare) void refetchShare();
    }, [workspace?.id, albumId, mayShare, refetchActivity, refetchShare]),
  );

  const sent = !!share.data?.link;
  // Until it is known, or when asking failed, neither step claims anything.
  const unsure = (failed: boolean) => (failed ? 'Couldn’t check. Pull down to try again' : 'Checking…');
  const photos =
    added > 0
      ? `${plural(added, 'file')} in ${albumName ?? `${names.size} albums`}`
      : !workspace
        ? 'Into an album for this job'
        : activity
          ? 'None yet'
          : unsure(activityFailed);
  const link =
    names.size > 1
      ? 'Choose the album to send'
      : !albumId
        ? 'Once the photos are in'
        : share.data
          ? (albumName as string)
          : unsure(albumFailed || albumPaused || share.isError || share.isPaused);
  return (
    <Panel>
      <SectionHeading className="px-5">What’s left on this one</SectionHeading>
      <Step
        icon={ImagePlusIcon}
        done={added > 0}
        title={added > 0 ? 'Photos added' : 'Add the photos'}
        sub={photos}
        onPress={addPhotos}
      />
      {album && !mayShare ? null : (
        <Step
          divided
          icon={LinkIcon}
          done={sent}
          title={sent ? 'Client link is on' : 'Send them the link'}
          sub={link}
          onPress={
            albumId
              ? () => router.push(`/albums/${albumId}?link=1`)
              : names.size > 1 && workspace
                ? () => router.push(`/workspaces/${workspace.id}`)
                : undefined
          }
          button={names.size > 1 ? 'Choose' : share.data && !sent ? 'Send' : undefined}
        />
      )}
      {booking ? (
        <Step
          divided
          icon={HandCoinsIcon}
          title={recordTitle(booking)}
          sub={`Agreed with ${firstName(booking.counterparty)}`}
          onPress={() => recordBooking(booking.bookingId)}
          button="Record"
        />
      ) : null}
    </Panel>
  );
}

function Step({
  icon,
  title,
  sub,
  done = false,
  divided = false,
  button,
  onPress,
}: {
  icon: LucideIcon;
  title: string;
  sub: string;
  done?: boolean;
  divided?: boolean;
  button?: string;
  onPress?: () => void;
}) {
  return (
    <HomeRow
      divided={divided}
      lead={<LeadTile icon={done ? CheckIcon : icon} tone={done ? 'done' : undefined} />}
      title={title}
      sub={sub}
      onPress={onPress}
      accessibilityLabel={`${done ? 'Done. ' : ''}${title}. ${sub}`}
      end={button && onPress ? <Button size="sm" label={button} accessibilityLabel={title} onPress={onPress} /> : undefined}
    />
  );
}
