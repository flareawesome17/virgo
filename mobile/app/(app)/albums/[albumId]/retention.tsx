import { useState } from 'react';
import { Text, View } from 'react-native';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { useLocalSearchParams } from 'expo-router';
import {
  retentionInput,
  retentionOf,
  retentionReady,
  retentionSummary,
  sameRetention,
  type Album,
  type Retention,
} from '@/src/api';
import { useAlbum, useAuth, useUpdateAlbum } from '@/src/hooks';
import { DetailFallback } from '@/components/DetailFallback';
import { FormFooter, FormHint, FormLabel, FormSaveError } from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { InsetFrame } from '@/components/InsetFrame';
import { RetentionPicker } from '@/components/RetentionPicker';
import { goBackOr } from '@/components/ScreenHeader';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { toast } from '@/src/lib/toast';

/**
 * How long an album keeps its files, changed after it was made.
 *
 * It could only be set once, on the create screen, from a short list. An
 * album delivered in March whose contract says "until 30 June" had no way to
 * say so, then or later.
 *
 * A screen rather than a sheet: the calendar is tall, and the field for a
 * number of days brings up a keyboard a sheet would sit behind.
 */
export default function AlbumRetentionScreen() {
  const { albumId } = useLocalSearchParams<{ albumId: string }>();
  const album = useAlbum(albumId);

  if (!album.data) {
    return (
      <DetailFallback
        form
        title="Keep the files"
        what="this album"
        gone="It was deleted, or it is no longer shared with you."
        error={album.error}
        failed={album.isError || album.isPaused}
        onRetry={() => void album.refetch()}
      />
    );
  }

  // Keyed by album, so what is picked starts from the album's own setting.
  return <RetentionEditor key={album.data.id} album={album.data} />;
}

function RetentionEditor({ album }: { album: Album }) {
  const pageBottom = usePageBottom();
  const { user } = useAuth();
  const update = useUpdateAlbum();
  const current = retentionOf(album);
  const [retention, setRetention] = useState<Retention>(current);
  // Why the last save failed, said above the button rather than in an alert.
  const [saveError, setSaveError] = useState<unknown>(null);
  const { allowLeave } = useDiscardGuard(retention);

  const isOwner = !!user && album.user_id === user.id;
  const ready = isOwner && !sameRetention(current, retention) && retentionReady(retention) && !update.isPending;

  const save = () => {
    setSaveError(null);
    update.mutate(
      { id: album.id, ...retentionInput(retention) },
      {
        onSuccess: () => {
          allowLeave();
          toast('Saved');
          goBackOr(`/albums/${album.id}`);
        },
        onError: (error) => setSaveError(error),
      },
    );
  };

  return (
    <InsetFrame edges={['top']}>
      <FormHeader title="Keep the files" subtitle={album.name} />
      <KeyboardFrame>
        <KeyboardScroll
          contentContainerStyle={{
            padding: PAGE_MARGIN,
            paddingBottom: isOwner ? 32 : pageBottom,
            gap: SECTION_GAP,
          }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <View className="rounded-[14px] bg-muted p-4 gap-0.5">
            <FormLabel>Now</FormLabel>
            <Text className="text-foreground text-body">{retentionSummary(current)}</Text>
          </View>

          {isOwner ? (
            <RetentionPicker value={retention} onChange={setRetention} />
          ) : (
            <FormHint>Only the album’s owner can change this.</FormHint>
          )}

          {isOwner && retention.mode !== 'forever' && (
            <FormHint>
              Anything already past it is removed in the next overnight clean-up, and you’ll get a
              note saying how many files went. Removed files can’t be brought back.
            </FormHint>
          )}
        </KeyboardScroll>

        {isOwner && (
          <FormFooter
            label={update.isPending ? 'Saving…' : 'Save'}
            onPress={save}
            notice={saveError ? <FormSaveError error={saveError} title="Couldn’t save it" /> : undefined}
            disabled={!ready}
            busy={update.isPending}
          />
        )}
      </KeyboardFrame>
    </InsetFrame>
  );
}
