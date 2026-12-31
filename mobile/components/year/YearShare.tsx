import { useState } from 'react';
import { Platform, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { Image } from 'expo-image';
import { CheckIcon, DownloadIcon, ShareIcon, XIcon } from 'lucide-react-native';
import { Button, TextButton } from '@/components/Button';
import { useCaret } from '@/components/caret';
import { usePlaceholderColor } from '@/components/Form';
import { InsetFrame } from '@/components/InsetFrame';
import { KeyboardFrame, KeyboardScroll, useKeyboardReveal } from '@/components/KeyboardForm';
import { LoadFailed } from '@/components/LoadFailed';
import { PersonFace } from '@/components/PersonFace';
import { Skeleton } from '@/components/Skeleton';
import { YearBar, useYearInsets } from '@/components/year/YearBar';
import { saveYearPicture, sendYearPicture } from '@/components/year/year-picture';
import type { YearPhoto } from '@/src/api';
import { useAuth, useShareYear, useYearPicture } from '@/src/hooks';
import { askFeedTop } from '@/src/lib/feed-top';
import { goToTab } from '@/src/lib/navigation';
import { markSavedToDevice, useSavedToDevice } from '@/src/lib/saved-to-device';
import { toast, toastError } from '@/src/lib/toast';

const CAPTION_LIMIT = 2200;
/** Everything on the page but the picture, so a short phone gets a smaller picture and still shows Share. */
const AROUND = 408;

/**
 * The picture that would be posted, the words to go with it, and where to:
 * the feed, the phone's Photos, or (iPhone) another app.
 */
export function YearShare({
  picked,
  caption,
  onCaption,
  onPhotos,
  onClose,
}: {
  picked: YearPhoto[];
  caption: string;
  onCaption: (caption: string) => void;
  onPhotos: () => void;
  onClose: () => void;
}) {
  const { height } = useWindowDimensions();
  const insets = useYearInsets();
  const { user, profile } = useAuth();
  const share = useShareYear();
  const fileKeys = picked.map((photo) => photo.fileKey);
  const picture = useYearPicture(fileKeys);
  const base64 = picture.data?.base64;
  // Not only an error: with no signal the second try is put off until there is
  // one, and that must not look like a picture still being made.
  const failed = !base64 && !picture.isFetching;

  const savedKey = `year-2026:${fileKeys.join('|')}`;
  const saved = useSavedToDevice(savedKey);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const width = Math.max(180, Math.min(300, (height - insets.top - insets.bottom - AROUND) / 1.25));

  const post = () => {
    share.mutate(
      { fileKeys, caption: caption.trim() || undefined },
      {
        // To where it now is, as any post goes: the feed, from its top.
        onSuccess: ({ showcaseId }) => {
          goToTab('/(app)/(tabs)/feed');
          askFeedTop();
          toast({ text: 'Shared to the feed', action: { label: 'View', onPress: () => router.push(`/showcase/${showcaseId}`) } });
        },
        onError: (err) => toastError('Couldn’t share it', err, post),
      },
    );
  };

  const save = async () => {
    if (!base64 || saving) return;
    setSaving(true);
    if (await saveYearPicture(base64)) markSavedToDevice([savedKey]);
    setSaving(false);
  };

  const send = async () => {
    if (!base64 || sending) return;
    setSending(true);
    await sendYearPicture(base64);
    setSending(false);
  };

  return (
    <InsetFrame>
      <YearBar icon={XIcon} label="Close" title="Share your 2026" onLeave={onClose} />
      <KeyboardFrame>
        <KeyboardScroll contentContainerStyle={{ paddingBottom: insets.bottom + 12 }}>
          <View className="flex-row gap-3 px-4 pt-2">
            <PersonFace name={profile?.displayName ?? user?.email ?? ''} url={profile?.avatarUrl} size={40} />
            <Caption value={caption} onChange={onCaption} disabled={share.isPending} />
          </View>

          <View className="items-center mt-4">
            <View
              className="rounded-lg"
              style={{
                // What went wrong is a sentence, which needs the full width to read.
                width: failed ? 300 : width,
                height: width * 1.25,
                ...(base64
                  ? { shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 14, shadowOffset: { width: 0, height: 8 } }
                  : null),
              }}
            >
              {base64 ? (
                <Image
                  source={{ uri: `data:${picture.data?.contentType ?? 'image/jpeg'};base64,${base64}` }}
                  cachePolicy="memory"
                  contentFit="cover"
                  transition={160}
                  accessible
                  accessibilityLabel={`The picture to share, with ${picked.length} ${picked.length === 1 ? 'photo' : 'photos'} and your year in numbers`}
                  style={{ flex: 1, borderRadius: 14 }}
                />
              ) : failed ? (
                <View className="flex-1 rounded-lg bg-muted justify-center overflow-hidden">
                  <LoadFailed compact what="the picture" onRetry={() => void picture.refetch()} />
                </View>
              ) : (
                <View className="flex-1" accessible accessibilityRole="progressbar" accessibilityLabel="Making your picture">
                  <Skeleton style={{ flex: 1 }} />
                </View>
              )}
            </View>
            <TextButton label="Change photos" onPress={onPhotos} disabled={share.isPending} className="px-4 mt-2" />
          </View>

          <View className="px-6 mt-2 gap-3">
            <Button
              size="lg"
              label="Share to the feed"
              busy={share.isPending && 'Sharing…'}
              disabled={!base64}
              onPress={post}
            />
            <View className="flex-row gap-3">
              <Button
                tone="quiet"
                className="flex-1"
                icon={saved ? CheckIcon : DownloadIcon}
                label={saved ? 'Saved' : 'Save picture'}
                busy={saving && 'Saving…'}
                disabled={!base64}
                onPress={() => void save()}
              />
              {Platform.OS === 'ios' ? (
                <Button
                  tone="quiet"
                  className="flex-1"
                  icon={ShareIcon}
                  label="More"
                  accessibilityHint="Sends the picture to another app"
                  disabled={!base64 || sending}
                  onPress={() => void send()}
                />
              ) : null}
            </View>
            <Text className="text-muted-foreground text-meta text-center">Nobody sees it until you share it.</Text>
          </View>
        </KeyboardScroll>
      </KeyboardFrame>
    </InsetFrame>
  );
}

/** Its own component: the frame that keeps it above the keyboard is around it, not above the whole page. */
function Caption({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled: boolean }) {
  const caret = useCaret();
  const placeholder = usePlaceholderColor();
  const reveal = useKeyboardReveal();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      {...caret}
      value={value}
      onChangeText={onChange}
      onFocus={(event) => {
        setFocused(true);
        reveal.onFocus?.(event);
      }}
      onBlur={() => setFocused(false)}
      onContentSizeChange={() => {
        if (focused) reveal.onGrow?.();
      }}
      editable={!disabled}
      multiline
      scrollEnabled={false}
      maxLength={CAPTION_LIMIT}
      placeholder="Say something about your year"
      placeholderTextColor={placeholder}
      accessibilityLabel="Caption"
      className="flex-1 text-foreground text-heading min-h-11 py-2.5"
      style={{ textAlignVertical: 'top' }}
    />
  );
}
