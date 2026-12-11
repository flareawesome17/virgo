/**
 * The person's presets and Virgo's own, as the computer's editor lists them
 * (web/src/components/editor/use-presets.ts): the same query, so presets
 * made, renamed, moved or brought in on either show on both.
 */
import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/src/api';
import { photoPresetsApi, type NewPhotoPreset, type PhotoPreset } from '@/src/api/endpoints/photoPresets';
import { VIRGO_PRESETS, presetFromApi, type Preset } from './presets';

const PRESETS_KEY = ['photo-presets'] as const;

export { OWN_GROUP } from './preset-groups';

/** The API takes this many presets in one import. */
const IMPORT_CHUNK = 500;

export function usePhotoPresets() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: PRESETS_KEY,
    queryFn: () => photoPresetsApi.list(),
    staleTime: 60_000,
    retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
  });

  const presets = useMemo<Preset[]>(() => [...(query.data ?? []).map(presetFromApi), ...VIRGO_PRESETS], [query.data]);

  const rows = useCallback(
    (change: (rows: PhotoPreset[]) => PhotoPreset[]) => queryClient.setQueryData<PhotoPreset[]>(PRESETS_KEY, (now) => change(now ?? [])),
    [queryClient],
  );

  const create = useCallback(
    async (preset: NewPhotoPreset) => {
      const made = await photoPresetsApi.create(preset);
      rows((now) => [...now, made]);
      return presetFromApi(made);
    },
    [rows],
  );

  /** Several at once, all or none per 500. Returns how many went in. */
  const importMany = useCallback(
    async (presets: NewPhotoPreset[]) => {
      let done = 0;
      for (let at = 0; at < presets.length; at += IMPORT_CHUNK) {
        const made = await photoPresetsApi.import(presets.slice(at, at + IMPORT_CHUNK));
        rows((now) => [...now, ...made]);
        done += made.length;
      }
      return done;
    },
    [rows],
  );

  const update = useCallback(
    async (id: string, changes: Partial<Pick<PhotoPreset, 'name' | 'group' | 'settings'>>) => {
      const changed = await photoPresetsApi.update(id, changes);
      rows((now) => now.map((row) => (row.id === id ? changed : row)));
      return presetFromApi(changed);
    },
    [rows],
  );

  const remove = useCallback(
    async (ids: string[]) => {
      if (ids.length === 1) await photoPresetsApi.remove(ids[0]);
      else await photoPresetsApi.removeMany(ids);
      const gone = new Set(ids);
      rows((now) => now.filter((row) => !gone.has(row.id)));
    },
    [rows],
  );

  return { presets, loading: query.isLoading, failed: query.isError, retry: query.refetch, create, importMany, update, remove };
}
