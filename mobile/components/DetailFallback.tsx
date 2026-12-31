import { ActivityIndicator, View } from 'react-native';
import type { Href } from 'expo-router';
import { FileXIcon, type LucideIcon } from 'lucide-react-native';
import { InsetFrame } from '@/components/InsetFrame';
import { ApiError } from '@/src/api';
import { EmptyState } from '@/components/EmptyState';
import { FormHeader } from '@/components/FormHeader';
import { LoadFailed } from '@/components/LoadFailed';
import { ScreenHeader, goBackOr } from '@/components/ScreenHeader';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

/**
 * What a detail screen shows before it has its record: loading, gone, or out
 * of reach — each with a header and a way back.
 *
 * These screens used to render "Loading..." until the record arrived, which it
 * never did for a deleted event, a withdrawn invitation, a stale notification
 * or a phone with no signal. Their back button lived in the part that was
 * never drawn, so there was no way out either.
 */
export function DetailFallback({
  title,
  what,
  gone,
  error,
  failed,
  onRetry,
  form = false,
  icon = FileXIcon,
  fallback,
}: {
  /** The header title, as the loaded screen would name it. */
  title: string;
  /** For the retry state, as a noun phrase: "this event". */
  what: string;
  /** Why it might not be there, for the 404 state. */
  gone: string;
  error: unknown;
  /** True when the query failed or is paused offline. */
  failed: boolean;
  onRetry: () => void;
  /** The loaded screen is a form: its X and centred title from the start. */
  form?: boolean;
  /** For the 404 state. */
  icon?: LucideIcon;
  /** Where Back goes when this was opened from outside the app. Home, without it. */
  fallback?: Href;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  // The API answers "not yours" and "not there" alike, deliberately, so ids
  // cannot be probed; to the reader both mean the same thing.
  const missing =
    error instanceof ApiError && (error.status === 404 || error.status === 403);

  return (
    <InsetFrame>
      {form ? (
        <FormHeader title={title} onClose={() => goBackOr(fallback)} />
      ) : (
        <ScreenHeader title={title} onBack={() => goBackOr(fallback)} />
      )}
      {missing ? (
        <View className="flex-1 justify-center pb-12">
          <EmptyState
            icon={icon}
            title="This is no longer available"
            body={gone}
            action={{ label: 'Go back', onPress: () => goBackOr(fallback) }}
          />
        </View>
      ) : failed ? (
        <LoadFailed what={what} onRetry={onRetry} />
      ) : (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={palette.primary} />
        </View>
      )}
    </InsetFrame>
  );
}
