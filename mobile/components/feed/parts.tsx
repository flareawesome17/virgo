import { useAuth } from '@/src/hooks';

/** The town out of "Cebu City, Cebu": one line has no room for the province. */
export const townOf = (location: string | null | undefined): string | null =>
  location?.split(',')[0].trim() || null;

/** Who is signed in, for their own picture and name. */
export function useMe(): { name: string; avatarUrl: string | null } {
  const { user, profile } = useAuth();
  return {
    name: profile?.displayName?.trim() || user?.email.split('@')[0] || '',
    avatarUrl: profile?.avatarUrl ?? null,
  };
}
