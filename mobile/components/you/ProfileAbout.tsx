import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import {
  AtSignIcon,
  Building2Icon,
  CalendarCheckIcon,
  CalendarIcon,
  CopyIcon,
  GlobeIcon,
  MapPinIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { ProfileDetails, type ProfileDetailRow } from '@/components/ProfileParts';
import { useAuth, useProfileSettings } from '@/src/hooks';
import { profileUrl } from '@/src/api';
import { SITE, SITE_HOST } from '@/src/lib/profile-media';

// Every icon drawn here, including the ones handed to ProfileDetails: it draws
// them by class, which only works once registered.
for (const Icon of [
  AtSignIcon, Building2Icon, CalendarCheckIcon, CalendarIcon, CopyIcon,
  GlobeIcon, MapPinIcon,
]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

const TITLE = 'text-foreground text-heading leading-6 font-bold tracking-tight';

/**
 * The About tab of your own page: publishing it, your bio and the details.
 *
 * It opened with your profile as a card — cover, photo, name and three
 * counts — while it was a tab of Home. The head of the page says all of that
 * now, over every tab, with Edit and Share; the cover changes in Edit
 * profile, beside the photo.
 *
 * An unpublished address answers "not found" to everybody else, so the card
 * here offers publishing first. The details and the bio are the session's, so
 * a save shows here the moment it lands.
 */
export function ProfileAbout() {
  const { user, profile } = useAuth();
  const { settings } = useProfileSettings();
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
  }, []);

  if (!profile || !user) return null;

  const handle = settings?.handle ?? null;
  const published = Boolean(settings?.published && handle);

  const copyLink = async () => {
    if (!handle) return;
    await Clipboard.setStringAsync(profileUrl(handle, SITE));
    setCopied(true);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 2000);
  };

  const website = profile.website?.trim() || null;
  const studio = profile.studioName?.trim() || null;

  // Whether you are taking work leads: it is the line a visitor acts on.
  const rows: ProfileDetailRow[] = [];
  if (profile.availableForBookings) {
    rows.push({ icon: CalendarCheckIcon, text: 'Available for bookings', tone: 'success' });
  }
  if (profile.location?.trim()) rows.push({ icon: MapPinIcon, text: profile.location.trim() });
  if (studio) {
    rows.push({
      icon: Building2Icon,
      text: studio,
      // The studio is private until they choose to show it, and this is
      // supposed to be what visitors see — so say it is not there for them.
      sub: profile.showStudio ? undefined : 'Hidden from your profile',
    });
  }
  if (handle) {
    rows.push({
      icon: AtSignIcon,
      text: `${SITE_HOST}/@${handle}`,
      sub: published ? undefined : 'Not published yet',
      trailing: published ? (
        <Pressable
          onPress={copyLink}
          accessibilityRole="button"
          accessibilityLabel={copied ? 'Link copied' : 'Copy link to your profile'}
          hitSlop={8}
          className="flex-row items-center gap-1.5 min-h-11 pl-2 active:opacity-60"
        >
          <CopyIcon size={14} className="text-primary" />
          <Text className="text-primary text-body font-semibold">
            {copied ? 'Copied' : 'Copy'}
          </Text>
        </Pressable>
      ) : (
        <Pressable
          onPress={() => router.push('/settings/public-profile')}
          accessibilityRole="button"
          accessibilityLabel="Publish your profile"
          hitSlop={8}
          className="min-h-11 justify-center pl-2 active:opacity-60"
        >
          <Text className="text-primary text-body font-semibold">Publish</Text>
        </Pressable>
      ),
    });
  }
  if (website) {
    rows.push({
      icon: GlobeIcon,
      text: website.replace(/^https?:\/\//i, ''),
      tone: 'link',
      onPress: () =>
        Linking.openURL(/^https?:\/\//i.test(website) ? website : `https://${website}`),
    });
  }
  rows.push({ icon: CalendarIcon, text: `On Virgo since ${new Date(profile.createdAt).getFullYear()}` });

  const bio = profile.bio?.trim() || null;

  return (
    <View className="px-5 pt-5 gap-7">
      {settings && !published && (
        <View className="bg-card rounded-[20px] border border-border/40 p-4">
          <View className="flex-row items-center gap-2">
            <GlobeIcon size={18} className="text-primary" />
            <Text className="text-foreground text-body font-semibold">Publish your profile</Text>
          </View>
          <Text className="text-muted-foreground text-meta leading-5 mt-2">
            {settings.handle
              ? `Only you can see this page. Publish it so people looking to hire can find you at ${SITE_HOST}/@${settings.handle}.`
              : 'Only you can see this page. Choose a handle and publish it so people looking to hire can find you.'}
          </Text>
          {settings.blockers.length > 0 && (
            <View className="mt-2">
              <Text className="text-foreground text-meta font-semibold">Still to do</Text>
              {settings.blockers.map((blocker) => (
                <Text key={blocker} className="text-muted-foreground text-meta leading-5 mt-0.5">
                  · {blocker}
                </Text>
              ))}
            </View>
          )}
          <Pressable
            onPress={() => router.push('/settings/public-profile')}
            accessibilityRole="button"
            className="bg-action rounded-[14px] min-h-11 mt-3 items-center justify-center active:opacity-60"
          >
            <Text className="text-action-foreground text-body font-semibold">Set up public profile</Text>
          </Pressable>
        </View>
      )}

      <View>
        <Text accessibilityRole="header" className={TITLE}>
          Bio
        </Text>
        {bio ? (
          <Text className="text-foreground text-body leading-[22px] mt-2">{bio}</Text>
        ) : (
          <View className="mt-2">
            <Text className="text-muted-foreground text-body leading-[22px]">
              Add a short bio so people know what you do.
            </Text>
            <Pressable
              onPress={() => router.push('/settings/profile')}
              accessibilityRole="button"
              hitSlop={10}
              className="mt-1.5 self-start active:opacity-60"
            >
              <Text className="text-primary text-body font-semibold">Add bio</Text>
            </Pressable>
          </View>
        )}
      </View>

      <View>
        <Text accessibilityRole="header" className={`${TITLE} mb-2.5`}>
          Details
        </Text>
        <ProfileDetails rows={rows} />
      </View>
    </View>
  );
}
