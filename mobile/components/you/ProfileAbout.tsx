import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import {
  AtSignIcon,
  Building2Icon,
  CalendarCheckIcon,
  CalendarIcon,
  CheckIcon,
  CopyIcon,
  GlobeIcon,
  MapPinIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { Button, TextButton } from '@/components/Button';
import { ProfileDetails, openWebsite, type ProfileDetailRow } from '@/components/ProfileParts';
import { SectionHeading } from '@/components/SectionHeading';
import { useAuth, useProfileSettings } from '@/src/hooks';
import { profileUrl } from '@/src/api';
import { SITE, SITE_HOST } from '@/src/lib/profile-media';

// Every icon drawn here, including the ones handed to ProfileDetails: it draws
// them by class, which only works once registered.
for (const Icon of [
  AtSignIcon, Building2Icon, CalendarCheckIcon, CalendarIcon, GlobeIcon, MapPinIcon,
]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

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
        <TextButton
          icon={copied ? CheckIcon : CopyIcon}
          label={copied ? 'Copied' : 'Copy'}
          accessibilityLabel={copied ? 'Link copied' : 'Copy link to your profile'}
          onPress={() => void copyLink()}
          className="pl-2"
        />
      ) : (
        <TextButton
          label="Publish"
          accessibilityLabel="Publish your profile"
          onPress={() => router.push('/settings/public-profile')}
          className="pl-2"
        />
      ),
    });
  }
  if (website) {
    rows.push({
      icon: GlobeIcon,
      text: website.replace(/^https?:\/\//i, ''),
      tone: 'link',
      onPress: () => openWebsite(website),
    });
  }
  rows.push({ icon: CalendarIcon, text: `On Virgo since ${new Date(profile.createdAt).getFullYear()}` });

  const bio = profile.bio?.trim() || null;

  return (
    <View className="px-5 pt-5 gap-5">
      {settings && !published && (
        <View className="bg-card rounded-[20px] border border-border/40 p-4">
          <View className="flex-row items-center gap-2">
            <GlobeIcon size={18} className="text-primary" />
            <Text className="text-foreground text-body font-semibold">Publish your profile</Text>
          </View>
          <Text className="text-muted-foreground text-meta mt-2">
            {settings.handle
              ? `Only you can see this page. Publish it so people looking to hire can find you at ${SITE_HOST}/@${settings.handle}.`
              : 'Only you can see this page. Choose a handle and publish it so people looking to hire can find you.'}
          </Text>
          {settings.blockers.length > 0 && (
            <View className="mt-2">
              <Text className="text-foreground text-meta font-semibold">Still to do</Text>
              {settings.blockers.map((blocker) => (
                <Text key={blocker} className="text-muted-foreground text-meta mt-0.5">
                  · {blocker}
                </Text>
              ))}
            </View>
          )}
          <Button
            label="Set up public profile"
            onPress={() => router.push('/settings/public-profile')}
            className="mt-3"
          />
        </View>
      )}

      <View className="gap-2">
        <SectionHeading>Bio</SectionHeading>
        {bio ? (
          <Text className="text-foreground text-body">{bio}</Text>
        ) : (
          <View>
            <Text className="text-muted-foreground text-body">
              Add a short bio so people know what you do.
            </Text>
            {/* 44 to the finger, without that much room round the words. */}
            <TextButton label="Add bio" onPress={() => router.push('/settings/profile')} className="self-start -mb-3" />
          </View>
        )}
      </View>

      <View className="gap-2">
        <SectionHeading>Details</SectionHeading>
        <ProfileDetails rows={rows} />
      </View>
    </View>
  );
}
