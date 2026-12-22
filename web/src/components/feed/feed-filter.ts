'use client';

import { useCallback, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Bookmark, Globe, MapPin, Users, type LucideIcon } from 'lucide-react';
import { FEED_KINDS, type FeedKind, type FeedScope } from '@/api';

/** Whose work, in the order it is offered. "Kept" is a page of its own beside them. */
export const SCOPES: { value: FeedScope; label: string; icon: LucideIcon }[] = [
  { value: 'everyone', label: 'For everyone', icon: Globe },
  { value: 'connections', label: 'Connections', icon: Users },
  { value: 'near', label: 'Near you', icon: MapPin },
];
export const KEPT = { href: '/kept', label: 'Kept', icon: Bookmark };

export interface ShownFeed {
  scope: FeedScope;
  kind: FeedKind | undefined;
}

const addressOf = ({ scope, kind }: ShownFeed) => {
  const query = new URLSearchParams();
  if (scope !== 'everyone') query.set('show', scope);
  if (kind) query.set('kind', kind);
  const text = query.toString();
  return text ? `/feed?${text}` : '/feed';
};

/**
 * What the feed is narrowed to, kept in the address: a reload, a link and
 * coming back from somebody's profile all land on the feed that was open.
 * Anything the address says that is not one of ours is everyone's work.
 */
export function useShownFeed(): [ShownFeed, (next: Partial<ShownFeed>) => void] {
  const router = useRouter();
  const params = useSearchParams();
  const show = params.get('show');
  const asked = params.get('kind');

  const shown = useMemo<ShownFeed>(
    () => ({
      scope: SCOPES.find((scope) => scope.value === show)?.value ?? 'everyone',
      kind: FEED_KINDS.find((kind) => kind.value === asked)?.value,
    }),
    [show, asked],
  );

  // replace, not push: trying one filter after another should not fill Back
  // with this page.
  const change = useCallback(
    (next: Partial<ShownFeed>) =>
      router.replace(addressOf({ ...shown, ...next }), { scroll: false }),
    [router, shown],
  );

  return [shown, change];
}
