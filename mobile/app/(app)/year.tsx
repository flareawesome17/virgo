import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, BackHandler, View } from 'react-native';
import { Redirect } from 'expo-router';
import { XIcon } from 'lucide-react-native';
import { InsetFrame } from '@/components/InsetFrame';
import { LoadFailed } from '@/components/LoadFailed';
import { goBackOr } from '@/components/ScreenHeader';
import { YearBar } from '@/components/year/YearBar';
import { YearClip } from '@/components/year/YearClip';
import { YearPhotos } from '@/components/year/YearPhotos';
import { YearShare } from '@/components/year/YearShare';
import { ApiError, YEAR_PICKS, type YearWrap } from '@/src/api';
import { useAuth, useTheme, useYearWrap } from '@/src/hooks';
import { DEFAULT_CAPTION, firstName, hasClip, isNewYear, yearScenes } from '@/src/lib/year-wrap';
import { markYear } from '@/src/lib/year-seen';
import { PALETTES } from '@/theme';

/**
 * "Your 2026", full screen (boards 374–376): the clip, then changing its
 * photographs and sharing the picture made of them.
 *
 * Opened from Home or from your own page, which already hold the year, so it
 * starts at once. Reached any other way, it asks first.
 */
export default function YearScreen() {
  const { isDark } = useTheme();
  const year = useYearWrap();

  if (hasClip(year.data)) return <Year wrap={year.data} />;
  // Nothing to make a clip of, or the season is over: there is no page to show.
  const over = year.error instanceof ApiError && year.error.status === 404;
  if (year.isSuccess || over) return <Redirect href="/(app)/(tabs)" />;
  return (
    <InsetFrame>
      <YearBar icon={XIcon} label="Close" title="Your 2026" onLeave={() => goBackOr()} />
      {year.isFetching ? (
        <View className="flex-1 items-center justify-center" accessible accessibilityRole="progressbar" accessibilityLabel="Loading">
          <ActivityIndicator size="large" color={(isDark ? PALETTES.dark : PALETTES.light).primary} />
        </View>
      ) : (
        <LoadFailed what="your 2026" onRetry={() => void year.refetch()} />
      )}
    </InsetFrame>
  );
}

type Step = 'clip' | 'share' | 'photos';

function Year({ wrap: latest }: { wrap: YearWrap }) {
  const { user, profile } = useAuth();
  // The year as it was when this opened: a refetch behind it must not change
  // how many scenes there are while one is playing.
  const [wrap] = useState(latest);
  const name = firstName(profile?.displayName);

  const [step, setStep] = useState<Step>('clip');
  /** Where Change photos was opened from, and so where it goes back to. */
  const [from, setFrom] = useState<'clip' | 'share'>('clip');
  const [index, setIndex] = useState(0);
  const [picks, setPicks] = useState(() => wrap.choices.slice(0, YEAR_PICKS).map((photo) => photo.fileKey));
  const [caption, setCaption] = useState(DEFAULT_CAPTION);

  const picked = useMemo(
    () => picks.flatMap((key) => wrap.choices.find((photo) => photo.fileKey === key) ?? []),
    [picks, wrap],
  );
  const scenes = useMemo(() => yearScenes(wrap, name, picked), [wrap, name, picked]);

  const userId = user?.id;
  const finished = index === scenes.length - 1;
  useEffect(() => {
    // From midnight, watching it is also the greeting's turn over.
    if (finished && userId) markYear(userId, { watched: true, ...(isNewYear() ? { greeted: true } : null) });
  }, [finished, userId]);

  const back = useCallback(() => setStep((at) => (at === 'photos' ? from : 'clip')), [from]);
  // Android's Back undoes the last step; on the clip itself it leaves, as X does.
  useEffect(() => {
    if (step === 'clip') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  }, [step, back]);

  const changeFrom = (where: 'clip' | 'share') => {
    setFrom(where);
    setStep('photos');
  };

  if (step === 'photos') {
    return (
      <YearPhotos
        choices={wrap.choices}
        picked={picks}
        onBack={back}
        onDone={(next) => {
          setPicks(next);
          back();
        }}
      />
    );
  }
  if (step === 'share') {
    return (
      <YearShare
        picked={picked}
        caption={caption}
        onCaption={setCaption}
        onPhotos={() => changeFrom('share')}
        onClose={back}
      />
    );
  }
  return (
    <YearClip
      scenes={scenes}
      index={index}
      onIndex={setIndex}
      onClose={() => goBackOr()}
      onShare={() => setStep('share')}
      onPhotos={() => changeFrom('clip')}
    />
  );
}
