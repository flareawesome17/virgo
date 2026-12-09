/**
 * The person's presets and Virgo's own, as the computer's editor lists them
 * (web/src/components/editor/use-presets.ts): the same query, so presets
 * made on either show on both.
 */
import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/src/api';
import { photoPresetsApi, type NewPhotoPreset, type PhotoPreset } from '@/src/api/endpoints/photoPresets';
import { VIRGO_PRESETS, presetFromApi, type Preset } from './presets';

const PRESETS_KEY = ['photo-presets'] as const;

export function usePhotoPresets() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: PRESETS_KEY,
    queryFn: () => photoPresetsApi.list(),
    staleTime: 60_000,
    retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
  });

  const presets = useMemo<Preset[]>(() => [...(query.data ?? []).map(presetFromApi), ...VIRGO_PRESETS], [query.data]);

  const create = useCallback(
    async (preset: NewPhotoPreset) => {
      const made = await photoPresetsApi.create(preset);
      queryClient.setQueryData<PhotoPreset[]>(PRESETS_KEY, (rows) => [...(rows ?? []), made]);
      return presetFromApi(made);
    },
    [queryClient],
  );

  return { presets, loading: query.isLoading, failed: query.isError, create };
}
