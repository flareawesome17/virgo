'use client';

import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api';
import type { NewPhotoPreset, PhotoPreset } from '@/api/endpoints/photoPresets';
import { VIRGO_PRESETS, presetFromApi, type Preset } from '@/lib/photo-edit/presets';
import { useEditStore } from './edit-store';

/** Where a person's own presets go unless they pick a group. */
export const OWN_GROUP = 'Yours';

export type PresetsStatus = 'loading' | 'ready' | 'error' | 'off';

/**
 * The person's presets and Virgo's own, and the changes to them.
 *
 * An API from before presets has no such route: Virgo's own still show, and
 * saving or importing says this server can't keep presets yet.
 */
export function usePresets() {
  const queryClient = useQueryClient();
  const store = useEditStore();
  const backend = store.presets;
  // The Library's copy (kept for offline) apart from the album editor's.
  const queryKey = useMemo(() => (store.id === 'album' ? ['photo-presets'] : ['photo-presets', store.id]), [store.id]);
  const query = useQuery({
    queryKey,
    queryFn: () => backend.list(),
    staleTime: 60_000,
    retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
  });
  const missingRoute = query.error instanceof ApiError && query.error.status === 404 && query.error.message.startsWith('Cannot ');
  const status: PresetsStatus = query.isSuccess ? 'ready' : missingRoute ? 'off' : query.isError ? 'error' : 'loading';

  const presets = useMemo<Preset[]>(() => [...(query.data ?? []).map(presetFromApi), ...VIRGO_PRESETS], [query.data]);

  const update = useCallback(
    (change: (rows: PhotoPreset[]) => PhotoPreset[]) =>
      queryClient.setQueryData<PhotoPreset[]>(queryKey, (rows) => change(rows ?? [])),
    [queryClient, queryKey],
  );

  const create = useCallback(
    async (preset: NewPhotoPreset) => {
      const made = await backend.create(preset);
      update((rows) => [...rows, made]);
      return presetFromApi(made);
    },
    [backend, update],
  );

  const importMany = useCallback(
    async (presets: NewPhotoPreset[]) => {
      const made = await backend.import(presets);
      update((rows) => [...rows, ...made]);
      return made.map(presetFromApi);
    },
    [backend, update],
  );

  const rename = useCallback(
    async (id: string, name: string) => {
      const changed = await backend.rename(id, name);
      update((rows) => rows.map((row) => (row.id === id ? changed : row)));
    },
    [backend, update],
  );

  const remove = useCallback(
    async (ids: string[]) => {
      await backend.remove(ids);
      const gone = new Set(ids);
      update((rows) => rows.filter((row) => !gone.has(row.id)));
    },
    [backend, update],
  );

  return { presets, status, refetch: query.refetch, create, importMany, rename, remove };
}

export type PresetsApi = ReturnType<typeof usePresets>;
