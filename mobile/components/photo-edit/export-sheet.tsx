/**
 * Save to Photos (board 225, worded by board 317): a new edited copy of each
 * phone photo goes into Photos, full size or 2048, drawn on the phone with no
 * internet; the originals stay as they are. Used by the Photo editor tab for
 * one photo or many, and by the editor's Save for a phone photo. It used to
 * promise "beside the original", which Photos doesn't do: the copy lands at
 * the photo's date. A toast says it worked, and Cancel stops a long one.
 */
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { CheckIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { useTheme } from '@/src/hooks';
import { canSaveToPhotos } from '@/src/lib/photo-permission';
import { toast } from '@/src/lib/toast';
import type { ExportOptions, ExportSize } from '@/src/lib/photo-edit/phone/phone-export';
import { PALETTES } from '@/theme';

export function ExportSheet({
  visible,
  count,
  onClose,
  run,
}: {
  visible: boolean;
  count: number;
  onClose: () => void;
  /**
   * Saves, telling how far it has got: photos done, and the current one's
   * share. Stops before saving another once `signal` is aborted.
   */
  run: (
    options: ExportOptions,
    onProgress: (done: number, share: number) => void,
    signal: AbortSignal,
  ) => Promise<{ saved: number; problems: string[] }>;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [size, setSize] = useState<ExportSize>('full');
  const [details, setDetails] = useState(true);
  const [place, setPlace] = useState(false);
  const [progress, setProgress] = useState<{ done: number; share: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = progress !== null;
  const what = count === 1 ? 'the photo' : `${count} photos`;
  const abort = useRef<AbortController | null>(null);

  const start = async () => {
    if (!(await canSaveToPhotos('the edited photos'))) return;
    setProblem(null);
    setProgress({ done: 0, share: 0 });
    const controller = new AbortController();
    abort.current = controller;
    try {
      const result = await run(
        { size, details, place: details && place },
        (done, share) => setProgress({ done, share }),
        controller.signal,
      );
      if (controller.signal.aborted) {
        if (result.saved > 0) toast({ text: `Stopped. ${result.saved} of ${count} saved to Photos.`, icon: 'none' });
        onClose();
      } else if (result.problems.length) {
        setProblem(`${result.saved} of ${count} saved. ${result.problems.slice(0, 3).join(' ')}`);
      } else {
        toast({ text: count === 1 ? 'Saved to Photos' : `${count} photos saved to Photos` });
        onClose();
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'It couldn’t be saved.');
    } finally {
      abort.current = null;
      setProgress(null);
    }
  };

  const option = (value: ExportSize, label: string, detail: string) => {
    const on = value === size;
    return (
      <Pressable
        key={value}
        accessibilityRole="radio"
        accessibilityState={{ checked: on, disabled: busy }}
        disabled={busy}
        onPress={() => setSize(value)}
        className={`flex-row items-start gap-3 px-3.5 py-3 rounded-[14px] border ${on ? 'bg-muted border-input' : 'border-border'}`}
      >
        <View className={`w-5 h-5 mt-0.5 rounded-full items-center justify-center border-2 ${on ? 'border-primary' : 'border-input'}`}>
          {on && <View className="w-2.5 h-2.5 rounded-full bg-primary" />}
        </View>
        <View className="flex-1">
          <Text className="text-foreground text-[15px] font-semibold leading-5">{label}</Text>
          <Text className="text-muted-foreground text-[13px] leading-[18px] mt-0.5">{detail}</Text>
        </View>
      </Pressable>
    );
  };

  const check = (on: boolean, label: string, detail: string | null, onPress: () => void, disabled = false) => (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on, disabled: busy || disabled }}
      disabled={busy || disabled}
      onPress={onPress}
      className="flex-row items-start gap-3 py-2 px-1 active:opacity-60"
      style={{ opacity: disabled ? 0.4 : 1 }}
    >
      <View className={`w-5 h-5 mt-0.5 rounded-md items-center justify-center ${on ? 'bg-primary' : 'border-2 border-input'}`}>
        {on && <CheckIcon size={14} color={palette.primaryForeground} strokeWidth={3} />}
      </View>
      <View className="flex-1">
        <Text className="text-foreground text-[15px] leading-5">{label}</Text>
        {detail && <Text className="text-muted-foreground text-[13px] leading-[18px]">{detail}</Text>}
      </View>
    </Pressable>
  );

  const label = progress
    ? count === 1
      ? `Saving ${Math.round(progress.share * 100)}%`
      : `Saving ${Math.min(progress.done + 1, count)} of ${count}`
    : 'Save to Photos';

  return (
    <BottomSheet visible={visible} onClose={onClose} dismissible={!busy}>
      <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 8 }}>
        <View className="px-1 pt-1 pb-1">
          <Text accessibilityRole="header" className="text-foreground text-[19px] font-bold">
            {count === 1 ? 'Save to Photos' : `Save ${count} photos to Photos`}
          </Text>
          <Text className="text-muted-foreground text-[13px] leading-[18px] mt-1">
            {count === 1
              ? 'A new edited copy goes into your Photos. The original stays as it is.'
              : 'New edited copies go into your Photos. The originals stay as they are.'}{' '}
            Works with no internet.
          </Text>
        </View>
        {option('full', 'Full size', 'JPEG, best quality')}
        {option('2048', '2048 px', `For sharing and social · about 1 MB${count === 1 ? '' : ' each'}`)}
        <View className="pt-1">
          {check(details, 'Keep the camera details', 'Date, camera and lens; place only if you turn it on', () => setDetails((on) => !on))}
          {check(details && place, 'Include where it was taken', null, () => setPlace((on) => !on), !details)}
        </View>
        {problem && <Text className="text-destructive text-[13px] leading-[18px] px-1">{problem}</Text>}
        <Pressable
          onPress={() => void start()}
          disabled={busy || count === 0}
          accessibilityRole="button"
          accessibilityLabel={busy ? label : `Save ${what} to Photos`}
          accessibilityState={{ busy }}
          className="h-[50px] rounded-full bg-action items-center justify-center flex-row gap-2 active:opacity-85"
        >
          {busy && <ActivityIndicator color={palette.actionForeground} />}
          <Text className="text-action-foreground text-base font-bold">{label}</Text>
        </Pressable>
        {busy && (
          <Pressable
            onPress={() => abort.current?.abort()}
            accessibilityRole="button"
            accessibilityLabel={count === 1 ? 'Cancel saving' : 'Stop after this photo'}
            className="h-11 items-center justify-center active:opacity-60"
          >
            <Text className="text-foreground text-[15px] font-semibold">{count === 1 ? 'Cancel' : 'Stop after this photo'}</Text>
          </Pressable>
        )}
      </View>
    </BottomSheet>
  );
}
