import { useEffect, useMemo, useState } from 'react';
import { Share, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { CircleAlertIcon, ExternalLinkIcon, Share2Icon } from 'lucide-react-native';
import { profilesApi, profileUrl } from '@/src/api';
import { useAuth, useProfileSettings, useSetHandle, useSetPublished, useTheme } from '@/src/hooks';
import { Button, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { DetailFallback } from '@/components/DetailFallback';
import { FormCard, FormField, FormInput, FormSwitchRow } from '@/components/Form';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { ScreenHeader } from '@/components/ScreenHeader';
import { shortDate } from '@/src/lib/dates';
import { CARD_GAP, PAGE_MARGIN, usePageBottom } from '@/src/lib/layout';
import { SITE, SITE_HOST } from '@/src/lib/profile-media';
import { toast, toastError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

/**
 * The public profile controls.
 *
 * Its own screen rather than another section on Profile: publishing yourself to
 * the open web is a different decision from editing your bio, and it deserves
 * the room to say what it actually does.
 */
export default function PublicProfileScreen() {
  const pageBottom = usePageBottom();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { user, profile } = useAuth();
  const { settings, loadFailed, refetch } = useProfileSettings();
  const setPublished = useSetPublished();

  // It spun for as long as the settings were missing — forever, offline. The
  // error is left out: your own settings are never "gone", so every failure
  // offers the retry.
  if (!settings) {
    return (
      <DetailFallback
        title="Public profile"
        what="your public profile"
        gone=""
        error={null}
        failed={loadFailed}
        onRetry={() => void refetch()}
      />
    );
  }

  const publish = (next: boolean) =>
    setPublished.mutate(next, { onError: (error) => toastError('Not yet', error, () => publish(next)) });

  const name = profile?.displayName?.trim() || user?.email.split('@')[0] || '';
  const shareable = settings.published && settings.handle ? settings.handle : null;

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader title="Public profile" />

      {/* The address box is last on the page: the frame scrolls it clear of
          the keyboard, which a plain ScrollView left on Android. */}
      <KeyboardFrame>
        <KeyboardScroll
          className="flex-1"
          contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: pageBottom, gap: CARD_GAP }}
          keyboardShouldPersistTaps="handled"
        >
          <FormCard>
            <FormSwitchRow
              first
              label="Show my profile publicly"
              hint="A page anyone can see, so people looking to hire can find you and send work. Off unless you turn it on."
              value={settings.published}
              disabled={setPublished.isPending || (!settings.published && !settings.canPublish)}
              onValueChange={publish}
            />

            {!settings.canPublish && settings.blockers.length > 0 ? (
              <View className="flex-row gap-3 rounded-[14px] bg-warning/10 p-3 mx-4 mt-1 mb-4">
                <CircleAlertIcon size={20} color={palette.warning} />
                <View className="flex-1">
                  <Text className="text-warning text-body font-semibold">Before you can publish</Text>
                  {settings.blockers.map((blocker) => (
                    <Text key={blocker} className="text-foreground text-meta mt-0.5">
                      · {blocker}
                    </Text>
                  ))}
                </View>
              </View>
            ) : null}

            {shareable ? (
              <View className="flex-row flex-wrap items-center gap-x-5 px-4 pb-1">
                {/* Their own page, in the app — the same view a signed-in visitor
                    gets, so there is no need to leave to check it. */}
                <TextButton
                  icon={ExternalLinkIcon}
                  label="View my profile"
                  onPress={() => router.push(`/u/${shareable}`)}
                />
                {/* Sharing is the one case that genuinely wants the public URL:
                    it is going into somebody's Instagram bio, not the app. The
                    same message as Share on your own page (you.tsx). */}
                <TextButton
                  tone="quiet"
                  icon={Share2Icon}
                  label="Share link"
                  onPress={() => void Share.share({ message: `${name} on Virgo — ${profileUrl(shareable, SITE)}` })}
                />
              </View>
            ) : null}
          </FormCard>

          <HandleCard current={settings.handle} changedAt={settings.handleChangedAt} />

          {/* No portfolio here any more. Work goes on a profile by being
              posted to the feed, which is one act rather than two — there is
              nothing to set up, and nothing that can be in one place and not
              the other. */}
        </KeyboardScroll>
      </KeyboardFrame>
    </SafeAreaView>
  );
}

/** Claim or change the handle, with live availability. */
function HandleCard({
  current, changedAt,
}: {
  current: string | null;
  changedAt: string | null;
}) {
  const [value, setValue] = useState(current ?? '');
  const [debounced, setDebounced] = useState('');
  const setHandle = useSetHandle();
  const confirm = useConfirm();

  useEffect(() => setValue(current ?? ''), [current]);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(value.trim().toLowerCase()), 350);
    return () => clearTimeout(id);
  }, [value]);

  const check = useQuery({
    queryKey: ['handle-available', debounced],
    queryFn: () => profilesApi.checkHandle(debounced),
    enabled: debounced.length >= 3 && debounced !== current,
  });

  const lockedUntil = useMemo(() => {
    if (!current || !changedAt) return null;
    const next = new Date(changedAt);
    next.setDate(next.getDate() + 30);
    return next > new Date() ? next : null;
  }, [current, changedAt]);

  const unchanged = value.trim().toLowerCase() === (current ?? '');
  const refused = !lockedUntil && !unchanged && !check.isFetching && check.data?.available === false;

  // Said back before it is done: the old address stops working at once and
  // the new one cannot be changed again for thirty days.
  const ask = () => {
    const next = value.trim().toLowerCase();
    confirm.ask({
      title: current ? `Change to ${SITE_HOST}/@${next}?` : `Claim ${SITE_HOST}/@${next}?`,
      message: current
        ? `${SITE_HOST}/@${current} stops working straight away, for every link you have shared. You can't change it again for 30 days.`
        : "This becomes your public link. You can't change it again for 30 days.",
      confirmLabel: current ? 'Change it' : 'Claim it',
      busyLabel: current ? 'Changing…' : 'Claiming…',
      tone: 'main',
      onConfirm: () => setHandle.mutateAsync(next),
      onDone: () => toast('Saved'),
    });
  };

  return (
    <FormCard>
      <View className="p-4 gap-3">
        <FormField
          label="Your address"
          wrong={refused}
          hint={
            lockedUntil ? (
              `You can change this again on ${shortDate(lockedUntil)}.`
            ) : unchanged ? (
              current
                ? 'Changing this breaks every link you have already shared — the old address is not kept or redirected.'
                : 'Letters, numbers and underscores. This becomes your public link.'
            ) : value.trim().length < 3 ? (
              'Three characters or more.'
            ) : check.isFetching ? (
              'Checking…'
            ) : check.data?.available ? (
              <Text className="text-success">Available</Text>
            ) : (
              check.data?.reason
            )
          }
        >
          <FormInput
            value={value}
            onChangeText={(v) => setValue(v.replace(/[^A-Za-z0-9_]/g, '').toLowerCase())}
            editable={!lockedUntil}
            wrong={refused}
            // One address, so no gap between its halves.
            lead={<Text className="text-muted-foreground text-control -mr-2.5">{SITE_HOST}/@</Text>}
            placeholder="yourname"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={30}
            accessibilityLabel={`Your address on ${SITE_HOST}`}
          />
        </FormField>
        {/* Under the field, not beside it: thirty characters need its width. */}
        <Button
          label={current ? 'Change' : 'Claim'}
          accessibilityLabel={current ? 'Change your address' : 'Claim your address'}
          disabled={
            unchanged || Boolean(lockedUntil) || value.trim().length < 3 ||
            setHandle.isPending || check.data?.available === false
          }
          onPress={ask}
        />
      </View>
      {confirm.element}
    </FormCard>
  );
}
