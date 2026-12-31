import { useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { BookmarkIcon, EllipsisIcon, FileXIcon } from 'lucide-react-native';
import { IconButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { EmptyState } from '@/components/EmptyState';
import { KeptGrid, KeptGridSkeleton } from '@/components/KeptGrid';
import { LoadFailed } from '@/components/LoadFailed';
import { NameSheet } from '@/components/NameSheet';
import { ScreenHeader, goBackOr } from '@/components/ScreenHeader';
import { ShelfMenuSheet } from '@/components/shelves/ShelfMenuSheet';
import { useShelfActions, useShelfEntries, useShelves } from '@/src/hooks';
import { ApiError } from '@/src/api';
import { toastError } from '@/src/lib/toast';

/** The API answers "not yours" and "not there" alike, so ids cannot be probed. */
const isGone = (error: unknown) =>
  error instanceof ApiError && (error.status === 404 || error.status === 403);

/**
 * One shelf, as a grid of what is on it (see KeptGrid).
 *
 * Every kept thing opens to its post with whoever made it at the top — that
 * credit is the reason keeping somebody's work is something they benefit from
 * rather than something done to them. The keeper's note sits above it.
 *
 * Your own shelf can be renamed, made private or public, and deleted from here,
 * and anything on it removed from its post. The API had all of that from the
 * start; the phone could only ever add.
 *
 * The header carries its name, and under it how much is kept, who sees it and
 * whose it is.
 */
export default function ShelfScreen() {
  const { id, own, name, by } = useLocalSearchParams<{
    id?: string;
    own?: string;
    name?: string;
    /** Whose shelf it is, when it is somebody else's and the opener knew. */
    by?: string;
  }>();
  const mine = own !== '0';
  // Somebody else's shelf reads through the public route, which returns the
  // public ones only. Defaults to your own, which is where most of these open
  // from.
  const { entries, isLoading, loadFailed, error, refetch } = useShelfEntries(id, {
    own: mine,
  });
  // Your shelves are usually cached already (the Taste tab lists them), and
  // this is what keeps the name and privacy current after a change here.
  const { shelves } = useShelves({ enabled: mine });
  const shelf = mine ? shelves.find((s) => s.id === id) : undefined;
  const title = shelf?.name ?? name ?? 'Shelf';
  const { updateShelf, removeShelf, unkeep } = useShelfActions();
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const confirm = useConfirm();

  // mutateAsync throughout: per-call callbacks are dropped if the screen has
  // gone by the time the answer lands, and a failure would vanish with them.
  const rename = (next: string) => {
    setRenaming(false);
    if (!id || next.trim() === shelf?.name) return;
    updateShelf.mutateAsync({ id, name: next.trim() }).catch((e: unknown) => {
      // A name already taken is refused the same however often it is sent.
      const taken = e instanceof ApiError && e.status === 409;
      toastError('Couldn’t rename it', e, taken ? undefined : () => rename(next));
    });
  };

  const setPublic = (isPublic: boolean) => {
    if (!id) return;
    updateShelf
      .mutateAsync({ id, isPublic })
      .catch((e: unknown) =>
        toastError('Couldn’t change who sees it', e, () => setPublic(isPublic)),
      );
  };

  const confirmDelete = () => {
    if (!id) return;
    confirm.ask({
      title: `Delete “${title}”?`,
      message: 'The shelf goes, and so does everything you kept on it. Nobody’s work is touched.',
      onConfirm: () => removeShelf.mutateAsync(id),
      onDone: () => goBackOr(),
    });
  };

  // Asked about, and its failure said, by the post sheet it is offered from.
  const remove = (showcaseId: string) => {
    if (!id) return Promise.resolve();
    return unkeep.mutateAsync({ shelfId: id, showcaseId });
  };

  const loaded = !isLoading && !loadFailed;
  const count = entries.length > 0 ? entries.length : loaded ? 0 : (shelf?.count ?? 0);
  // Somebody else's shelf is public or it would not have loaded; until it
  // has, nothing is claimed about it.
  const isPublic = mine ? shelf?.isPublic : loaded ? true : undefined;
  const meta = [
    count > 0 ? `${count} kept` : null,
    isPublic === undefined ? null : isPublic ? 'Public' : 'Private',
    mine ? (shelf ? 'by you' : null) : by ? `by ${by}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader
        title={title}
        subtitle={meta}
        right={
          shelf ? (
            <IconButton icon={EllipsisIcon} label="Shelf options" onPress={() => setMenuOpen(true)} />
          ) : null
        }
      />

      {isLoading ? (
        <KeptGridSkeleton />
      ) : loadFailed && entries.length === 0 && isGone(error) ? (
        // Deleted, or made private since the link was shared. Not a
        // connection problem, and trying again could only fail again.
        <EmptyState
          fill
          icon={FileXIcon}
          title="This shelf is no longer available"
          body="Whoever made it deleted it or made it private."
          action={{ label: 'Go back', onPress: () => goBackOr() }}
        />
      ) : loadFailed && entries.length === 0 ? (
        <LoadFailed what="this shelf" onRetry={() => refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState
          fill
          icon={BookmarkIcon}
          title="Nothing on this shelf"
          body="Work kept here shows up with whoever made it. If they take a piece down, it leaves the shelf."
        />
      ) : (
        <KeptGrid
          entries={entries}
          onRemove={shelf ? remove : undefined}
          onRefresh={() => refetch()}
          // Yours says so, and calls the note yours; anybody else's keeps the
          // post's own title.
          postTitle={mine ? 'From your shelf' : undefined}
          noteLabel={mine ? 'Why you kept it' : 'Why it was kept'}
        />
      )}

      <ShelfMenuSheet
        visible={menuOpen}
        name={title}
        isPublic={shelf?.isPublic ?? true}
        count={shelf?.count ?? entries.length}
        onClose={() => setMenuOpen(false)}
        onRename={() => setRenaming(true)}
        onTogglePrivacy={() => shelf && setPublic(!shelf.isPublic)}
        onDelete={confirmDelete}
      />

      <NameSheet
        // A fresh sheet per opening, so the field starts from the current name.
        key={renaming ? `open:${shelf?.name ?? ''}` : 'closed'}
        visible={renaming}
        initial={shelf?.name ?? ''}
        title="Rename shelf"
        label="Shelf name"
        onCancel={() => setRenaming(false)}
        onSave={rename}
      />
      {confirm.element}
    </SafeAreaView>
  );
}
