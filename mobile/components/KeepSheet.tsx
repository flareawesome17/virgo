import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { CheckIcon, GlobeIcon, LockIcon, PlusIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { DialogError } from '@/components/DialogCard';
import { FormCard, FormField, FormInput } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { SheetHeader } from '@/components/SheetHeader';
import { Skeleton } from '@/components/Skeleton';
import { NewShelfForm } from '@/components/shelves/NewShelfForm';
import { PickMark } from '@/components/PickMark';
import { ShelfMosaic, shelfCoverUrls } from '@/components/shelves/ShelfMosaic';
import { useShelfActions, useShelves } from '@/src/hooks';
import type { FeedItem } from '@/src/api';
import { announce } from '@/src/lib/announce';
import { PAGE_MARGIN } from '@/src/lib/layout';
import { profileActionMessage } from '@/src/lib/profile-media';
import { sayErrorLine } from '@/src/lib/say-error';

for (const Icon of [CheckIcon, GlobeIcon, LockIcon, PlusIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * Keeping somebody's work on a shelf.
 *
 * A shelf is a named group — the grouping is the taste, not the saving. And a
 * note on why you kept it is the part worth reading later; a bare save is a
 * number.
 *
 * What is kept is a pointer, never a copy. The sheet says so, because people
 * are right to wonder what happens to their work when a stranger keeps it.
 *
 * It also takes things off again. The shelves come back saying which already
 * hold this showcase; those say "Kept here", and tapping one asks, then
 * removes it, as does Take it off beside the title. Before, a kept post
 * offered "Change where" and could only be kept somewhere else.
 *
 * And it moves them. Choosing another shelf for something already kept offers
 * Move here — kept there, taken off where it was — beside keeping it on both,
 * which was the only thing a second shelf could do before.
 *
 * A new shelf is made in the sheet, in place of the list, and comes back
 * chosen: naming a shelf and keeping to it is one errand.
 */
export function KeepSheet({
  item,
  onClose,
  onKept,
}: {
  item: FeedItem | null;
  onClose: () => void;
  /** Where it went, so the next Keep can go there in one tap. */
  onKept?: (shelf: { id: string; name: string }) => void;
}) {
  const { shelves, isLoading, loadFailed, refetch } = useShelves({
    holding: item?.id,
    enabled: item !== null,
  });
  const { keep, unkeep, createShelf } = useShelfActions();
  const question = useConfirm();
  const keptOn = shelves.filter((shelf) => shelf.holds);
  const kept = keptOn.length > 0;

  const [chosen, setChosen] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [naming, setNaming] = useState(false);
  // Keeping to the new shelf and taking it off the old ones are separate
  // requests, with a moment between them when neither is pending.
  const [moving, setMoving] = useState(false);
  /** Why the last keep or move was refused, over the buttons. */
  const [problem, setProblem] = useState<string | null>(null);
  const refuse = (line: string) => {
    setProblem(line);
    announce(line);
  };

  // Each showcase starts fresh: last time's shelf and last time's reason are
  // about the last photograph, not this one.
  useEffect(() => {
    if (item) {
      setChosen(null);
      setNote('');
      setNaming(false);
      setMoving(false);
      setProblem(null);
    }
  }, [item?.id]);

  // With the keyboard up the list has less room, and the note sits at the
  // end of it, so the end is what stays in sight while it is being typed in.
  const list = useRef<ScrollView>(null);
  const typing = useRef(false);

  const busy = keep.isPending || createShelf.isPending || unkeep.isPending || moving;
  /** Somewhere new chosen for something already kept: it can move there. */
  const canMove = kept && chosen !== null && !keptOn.some((s) => s.id === chosen);

  const takeOff = (shelfId: string, name: string) => {
    if (!item) return;
    // Still "Kept" on the card if another shelf has it too.
    const stillKept = keptOn.length > 1;
    question.ask({
      title: `Take it off ${name}?`,
      message: 'It stays in the feed and on their profile.',
      confirmLabel: 'Take off',
      busyLabel: 'Taking it off…',
      onConfirm: () => unkeep.mutateAsync({ shelfId, showcaseId: item.id, stillKept }),
    });
  };

  /** Take it off, beside the title: the one shelf it is on, or all of them. */
  const takeOffAll = () => {
    if (!item || !kept) return;
    if (keptOn.length === 1) {
      takeOff(keptOn[0].id, keptOn[0].name);
      return;
    }
    // Taken from the front as each one goes, so that trying again after a
    // failure carries on with what is left.
    const left = [...keptOn];
    question.ask({
      title: 'Take it off your shelves?',
      message: `It is on ${left.map((shelf) => shelf.name).join(', ')}. It stays in the feed and on their profile.`,
      confirmLabel: 'Take off',
      busyLabel: 'Taking it off…',
      onConfirm: async () => {
        while (left.length > 0) {
          await unkeep.mutateAsync({
            shelfId: left[0].id,
            showcaseId: item.id,
            // Only the last one off makes the card say it is not kept.
            stillKept: left.length > 1,
          });
          left.shift();
        }
      },
    });
  };

  const addShelf = ({ name, isPublic }: { name: string; isPublic: boolean }) => {
    createShelf.mutate(
      { name, isPublic },
      {
        onSuccess: (result) => {
          setNaming(false);
          // Select what was just made, so naming a shelf and keeping to it is
          // one gesture rather than two.
          const made = result.data.find((s) => s.name.toLowerCase() === name.toLowerCase());
          if (made) setChosen(made.id);
        },
      },
    );
  };

  const confirm = () => {
    if (!item || !chosen) return;
    const shelf = shelves.find((s) => s.id === chosen);
    setProblem(null);
    keep.mutate(
      {
        shelfId: chosen,
        showcaseId: item.id,
        note: note.trim() || undefined,
        alreadyKept: kept,
      },
      {
        onSuccess: () => {
          if (shelf) onKept?.({ id: shelf.id, name: shelf.name });
          onClose();
        },
        onError: (error) => refuse(profileActionMessage(error, 'keep')),
      },
    );
  };

  const move = async () => {
    if (!item || !chosen) return;
    const shelf = shelves.find((s) => s.id === chosen);
    setMoving(true);
    setProblem(null);
    let landed = false;
    try {
      // Onto the new shelf first: a failure part-way leaves it kept twice,
      // which is fixable from here, rather than kept nowhere.
      await keep.mutateAsync({
        shelfId: chosen,
        showcaseId: item.id,
        note: note.trim() || undefined,
        alreadyKept: true,
      });
      landed = true;
      for (const old of keptOn) {
        await unkeep.mutateAsync({ shelfId: old.id, showcaseId: item.id, stillKept: true });
      }
      if (shelf) onKept?.({ id: shelf.id, name: shelf.name });
      onClose();
    } catch (error) {
      refuse(
        landed
          ? `It’s on ${shelf?.name ?? 'the new shelf'} now, but couldn’t be taken off where it was. Tap that shelf to take it off.`
          : sayErrorLine(error, 'Couldn’t move it'),
      );
    } finally {
      setMoving(false);
    }
  };

  return (
    <BottomSheet visible={item !== null} onClose={() => !busy && onClose()} dismissible={!busy}>
      {naming ? (
        <NewShelfForm
          onCancel={() => setNaming(false)}
          onSubmit={addShelf}
          pending={createShelf.isPending}
          error={createShelf.error ? profileActionMessage(createShelf.error, 'shelf') : null}
        />
      ) : (
        <>
          <SheetHeader
            // Known to be kept before the shelves say where.
            title={kept || (isLoading && item?.keptByMe) ? 'Kept' : 'Keep it on a shelf'}
            note={
              keptOn.length === 1
                ? `It is on ${keptOn[0].name}. Choose another shelf to move it, or keep it on both.`
                : kept
                  ? `It is on ${keptOn.map((shelf) => shelf.name).join(', ')}. Choose another shelf to move it there, or tap one it is on to take it off.`
                  : `What you keep always credits ${item?.maker?.displayName ?? 'the maker'}. They can take the work down; it is never copied out of their hands.`
            }
            right={
              kept ? (
                <TextButton
                  tone="danger"
                  icon={null}
                  label="Take it off"
                  onPress={takeOffAll}
                  disabled={busy}
                  className="px-2"
                />
              ) : undefined
            }
          />

          <ScrollView
            ref={list}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN }}
            onLayout={() => {
              if (typing.current) list.current?.scrollToEnd({ animated: true });
            }}
          >
            {isLoading ? (
              <ShelvesLoading />
            ) : loadFailed && shelves.length === 0 ? (
              // Not "no shelves": that offered only New shelf, and a second
              // shelf of the same name is how a failed load turned into clutter.
              <LoadFailed what="your shelves" onRetry={() => refetch()} compact />
            ) : (
              <FormCard>
                {shelves.map((shelf, index) => {
                  const on = chosen === shelf.id;
                  const holds = Boolean(shelf.holds);
                  return (
                    <Pressable
                      key={shelf.id}
                      onPress={() => {
                        setProblem(null);
                        if (holds) takeOff(shelf.id, shelf.name);
                        else setChosen(shelf.id);
                      }}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on || holds }}
                      accessibilityHint={holds ? 'Kept here. Double tap to take it off.' : undefined}
                      className={`min-h-[68px] flex-row items-center gap-3 px-4 py-2.5 active:opacity-60 ${
                        index === 0 ? '' : 'border-t border-border/40'
                      }`}
                    >
                      <ShelfMosaic urls={shelfCoverUrls(shelf)} size={48} radius={12} />
                      <View className="flex-1 min-w-0">
                        <Text
                          className="text-foreground text-body font-semibold"
                          numberOfLines={1}
                        >
                          {shelf.name}
                        </Text>
                        <View className="flex-row items-center gap-[5px]">
                          {shelf.isPublic ? (
                            <GlobeIcon size={12} className="text-muted-foreground" />
                          ) : (
                            <LockIcon size={12} className="text-muted-foreground" />
                          )}
                          <Text className="text-muted-foreground text-meta">
                            {shelf.count} kept · {shelf.isPublic ? 'Public' : 'Private'}
                          </Text>
                        </View>
                      </View>
                      {holds ? (
                        <View className="flex-row items-center gap-1">
                          <CheckIcon size={14} strokeWidth={2.5} className="text-success" />
                          <Text className="text-success text-meta font-semibold">
                            Kept here
                          </Text>
                        </View>
                      ) : (
                        <PickMark on={on} />
                      )}
                    </Pressable>
                  );
                })}

                <ListRow
                  first={shelves.length === 0}
                  // As wide as the shelves' pictures, so the names line up.
                  lead={
                    <View className="w-12 h-12 rounded-xl bg-muted items-center justify-center">
                      <PlusIcon size={20} className="text-foreground" />
                    </View>
                  }
                  title="New shelf"
                  arrow={false}
                  onPress={() => {
                    setProblem(null);
                    setNaming(true);
                  }}
                  disabled={busy}
                />
              </FormCard>
            )}

            {chosen && (
              <View className="pt-5">
                <FormField label="Why this one" optional hint="Shown on your shelf.">
                  <FormInput
                    value={note}
                    onChangeText={setNote}
                    maxLength={200}
                    accessibilityLabel="Why this one. Optional, and shown on your shelf"
                    onFocus={() => {
                      typing.current = true;
                    }}
                    onBlur={() => {
                      typing.current = false;
                    }}
                  />
                </FormField>
              </View>
            )}
          </ScrollView>

          <View className="px-5 pt-5 pb-3 gap-3">
            {problem ? <DialogError>{problem}</DialogError> : null}
            <View className="flex-row gap-3">
              {kept ? (
                <>
                  <Button
                    size="lg"
                    tone="quiet"
                    // "Both" is two; a third shelf is another.
                    label={keptOn.length === 1 ? 'Keep on both' : 'Keep here too'}
                    onPress={confirm}
                    disabled={!canMove || busy}
                    busy={keep.isPending && !moving && 'Keeping…'}
                    accessibilityHint="Keeps it on this shelf as well as where it is now"
                    className="flex-1"
                  />
                  <Button
                    size="lg"
                    label="Move here"
                    onPress={() => void move()}
                    disabled={!canMove || busy}
                    busy={moving && 'Moving…'}
                    className="flex-1"
                  />
                </>
              ) : (
                <Button
                  size="lg"
                  label="Keep it"
                  onPress={confirm}
                  disabled={!chosen || busy}
                  busy={keep.isPending && 'Keeping…'}
                  className="flex-1"
                />
              )}
            </View>
          </View>
        </>
      )}
      {/* Inside the sheet, so it opens over it. */}
      {question.element}
    </BottomSheet>
  );
}

/** The shelves' rows, in outline. */
function ShelvesLoading() {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading your shelves">
      <FormCard>
        {[0, 1, 2].map((i) => (
          <View
            key={i}
            className={`min-h-[68px] flex-row items-center gap-3 px-4 py-2.5 ${
              i === 0 ? '' : 'border-t border-border/40'
            }`}
          >
            <Skeleton className="rounded-xl" style={{ width: 48, height: 48 }} />
            <View className="flex-1 gap-2">
              <Skeleton style={{ width: '50%', height: 14 }} />
              <Skeleton style={{ width: '32%', height: 11 }} />
            </View>
          </View>
        ))}
      </FormCard>
    </View>
  );
}
