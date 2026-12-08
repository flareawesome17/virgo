'use client';

import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api';
import { photoPresetsApi, type NewPhotoPreset, type PhotoPreset } from '@/api/endpoints/photoPresets';
import { VIRGO_PRESETS, presetFromApi, type Preset } from '@/lib/photo-edit/presets';

const PRESETS_KEY = ['photo-presets'] as const;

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
  const query = useQuery({
    queryKey: PRESETS_KEY,
    queryFn: () => photoPresetsApi.list(),
    staleTime: 60_000,
    retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
  });
  const missingRoute = query.error instanceof ApiError && query.error.status === 404 && query.error.message.startsWith('Cannot ');
  const status: PresetsStatus = query.isSuccess ? 'ready' : missingRoute ? 'off' : query.isError ? 'error' : 'loading';

  const presets = useMemo<Preset[]>(() => [...(query.data ?? []).map(presetFromApi), ...VIRGO_PRESETS], [query.data]);

  const update = useCallback(
    (change: (rows: PhotoPreset[]) => PhotoPreset[]) =>
      queryClient.setQueryData<PhotoPreset[]>(PRESETS_KEY, (rows) => change(rows ?? [])),
    [queryClient],
  );

  const create = useCallback(
    async (preset: NewPhotoPreset) => {
      const made = await photoPresetsApi.create(preset);
      update((rows) => [...rows, made]);
      return presetFromApi(made);
    },
    [update],
  );

  const importMany = useCallback(
    async (presets: NewPhotoPreset[]) => {
      const made = await photoPresetsApi.import(presets);
      update((rows) => [...rows, ...made]);
      return made.map(presetFromApi);
    },
    [update],
  );

  const rename = useCallback(
    async (id: string, name: string) => {
      const changed = await photoPresetsApi.update(id, { name });
      update((rows) => rows.map((row) => (row.id === id ? changed : row)));
    },
    [update],
  );

  const remove = useCallback(
    async (ids: string[]) => {
      if (ids.length === 1) await photoPresetsApi.remove(ids[0]);
      else await photoPresetsApi.removeMany(ids);
      const gone = new Set(ids);
      update((rows) => rows.filter((row) => !gone.has(row.id)));
    },
    [update],
  );

  return { presets, status, refetch: query.refetch, create, importMany, rename, remove };
}

export type PresetsApi = ReturnType<typeof usePresets>;
