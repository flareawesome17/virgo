import { useCallback, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { queryKeys, storageApi } from '@/api';
import { usageQueryKey } from '@/hooks/useUsage';

/**
 * Files per delete request. The API takes up to 500 (ArrayMaxSize), but a
 * request that size could run past the wait for its answer when the store
 * was slow, and then nothing on screen changed although files had gone.
 */
const DELETE_BATCH = 100;

/**
 * Which files are chosen, for acting on several at once.
 *
 * Held as keys rather than positions: a list that pages in more files, or
 * loses one to a delete, would otherwise quietly move the selection onto
 * different photographs — the worst possible thing for a Delete button to be
 * pointed at.
 */
export function useSelection() {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  // Where the last plain toggle landed, so a shift-click can extend from it.
  const [anchor, setAnchor] = useState<string | null>(null);

  const toggle = useCallback((key: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setAnchor(key);
  }, []);

  /**
   * Selects everything between the anchor and `key`, inclusive, in the order
   * `ordered` gives. Without an anchor it is a plain toggle.
   */
  const extendTo = useCallback(
    (key: string, ordered: readonly string[]) => {
      const from = anchor ? ordered.indexOf(anchor) : -1;
      const to = ordered.indexOf(key);
      if (from === -1 || to === -1) {
        toggle(key);
        return;
      }
      const [start, end] = from < to ? [from, to] : [to, from];
      setSelected((current) => new Set([...current, ...ordered.slice(start, end + 1)]));
      setAnchor(key);
    },
    [anchor, toggle],
  );

  /** Adds or removes a whole set at once — a day, or everything loaded. */
  const setMany = useCallback((keys: readonly string[], on: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      for (const key of keys) {
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    setSelected(new Set());
    setAnchor(null);
  }, []);

  /** Drops keys that are no longer on screen, after a delete or a filter. */
  const keepOnly = useCallback((present: readonly string[]) => {
    const keep = new Set(present);
    setSelected((current) => {
      const next = new Set([...current].filter((key) => keep.has(key)));
      return next.size === current.size ? current : next;
    });
  }, []);

  return useMemo(
    () => ({
      selected,
      count: selected.size,
      active: selected.size > 0,
      has: (key: string) => selected.has(key),
      keys: () => [...selected],
      toggle,
      extendTo,
      setMany,
      clear,
      keepOnly,
    }),
    [selected, toggle, extendTo, setMany, clear, keepOnly],
  );
}

/**
 * Deletes a selection in one request.
 *
 * Refreshes the counts that depend on it as well as the grid: the album's
 * sections and totals, the album list's item counts, and storage used — a
 * delete that frees space the storage screen still reports is how people end
 * up deleting twice.
 */
export function useDeleteFiles(
  albumId: string | undefined,
  /** After each batch: how many have been dealt with, of how many. */
  options: { onProgress?: (done: number, total: number) => void } = {},
) {
  const queryClient = useQueryClient();
  const { onProgress } = options;
  return useMutation({
    // In batches, one after another. A selection over the API's 500 was
    // refused whole, with the validator's own words for an error.
    mutationFn: async (keys: string[]) => {
      const total = { deleted: 0, failed: 0 };
      for (let i = 0; i < keys.length; i += DELETE_BATCH) {
        const part = await storageApi.removeMany(keys.slice(i, i + DELETE_BATCH));
        total.deleted += part.deleted;
        total.failed += part.failed;
        onProgress?.(Math.min(i + DELETE_BATCH, keys.length), keys.length);
      }
      return total;
    },
    // Settled, not only succeeded: when a later batch fails, the earlier ones
    // have still gone, and the grid should stop showing them.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['storage', 'files', albumId ?? 'all'] }),
        albumId
          ? queryClient.invalidateQueries({ queryKey: queryKeys.albums.sections(albumId) })
          : Promise.resolve(),
        queryClient.invalidateQueries({ queryKey: queryKeys.albums.all }),
        queryClient.invalidateQueries({ queryKey: usageQueryKey }),
        // Counted from the same files: the workspace page kept the old totals.
        queryClient.invalidateQueries({ queryKey: queryKeys.workspaces.all }),
        queryClient.invalidateQueries({ queryKey: ['storage', 'breakdown'] }),
      ]),
  });
}
