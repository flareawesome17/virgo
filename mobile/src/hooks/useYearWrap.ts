import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys, yearWrapApi } from '@/src/api';

export const yearWrapQueryKey = ['me', 'year-wrap', 2026] as const;

/**
 * The year clip's data. A 404 (an older server, or the season is over) is an
 * ordinary answer: whoever asks draws nothing.
 */
export function useYearWrap(enabled = true) {
  return useQuery({
    queryKey: yearWrapQueryKey,
    queryFn: () => yearWrapApi.get(),
    enabled,
    // The links inside last twelve hours.
    staleTime: 30 * 60_000,
    retry: false,
  });
}

/** The picture to share, for these photographs in this order. */
export function useYearPicture(fileKeys: string[], enabled = true) {
  return useQuery({
    queryKey: [...yearWrapQueryKey, 'picture', fileKeys],
    queryFn: () => yearWrapApi.picture(fileKeys),
    enabled: enabled && fileKeys.length > 0,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    retry: 1,
  });
}

export function useShareYear() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { fileKeys: string[]; caption?: string }) => yearWrapApi.share(body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.feed.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.showcases.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.profile.page });
    },
  });
}
