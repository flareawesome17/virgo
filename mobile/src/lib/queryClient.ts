/**
 * Query Client Configuration
 *
 * Designer mode: no caching, always fetch fresh data, no offline persistence.
 * Standalone mode: full caching + offline persistence using AsyncStorage.
 */

import { QueryClient } from '@tanstack/react-query'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { wireLastAccount } from '@/src/lib/last-account'

const isDesigner = process.env.EXPO_PUBLIC_RAPIDNATIVE_MODE === 'designer'

// ─────────────────────────────────────────────────────────────────────────────
// Query Client
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How long the saved screens last on the phone: a week.
 *
 * They are what the app shows with no connection, and a day was too short for
 * that. A shoot in the mountains, or a phone left off over a long weekend, came
 * back to an app with nothing in it. Everything is still asked of the server as
 * soon as there is a connection; this only decides what can be shown before
 * then.
 */
const CACHE_MAX_AGE = 1000 * 60 * 60 * 24 * 7

export const queryClient = new QueryClient({
  defaultOptions: isDesigner
    ? {
        // Designer: no caching, always fetch fresh data
        queries: {
          staleTime: 0,
          gcTime: 0,
          retry: 2,
          retryDelay: (attemptIndex) =>
            Math.min(1000 * 2 ** attemptIndex, 30000),
          // Now that AppState drives focusManager (src/lib/query-focus.ts),
          // this fires when the app returns to the foreground — which is what
          // makes every screen current without a pull-to-refresh.
          refetchOnWindowFocus: true,
          refetchOnReconnect: true,
          networkMode: 'always',
        },
        mutations: {
          retry: false,
          networkMode: 'always',
        },
      }
    : {
        // Standalone: full caching + offline persistence
        queries: {
          // 30s, not 5 minutes. Stale data is what a focus refetch is meant
          // to replace, and a 5-minute window swallowed most of them.
          staleTime: 1000 * 30,
          gcTime: CACHE_MAX_AGE, // must be >= persister maxAge
          retry: 2,
          retryDelay: (attemptIndex) =>
            Math.min(1000 * 2 ** attemptIndex, 30000),
          // See the designer branch: focusManager is wired to AppState, so
          // returning to the app refreshes what is on screen.
          refetchOnWindowFocus: true,
          refetchOnReconnect: true,
          networkMode: 'offlineFirst',
        },
        mutations: {
          retry: false,
          networkMode: 'offlineFirst',
        },
      },
})

// Before anything can sign in or check the session: the saved account follows
// every change to it from the first one.
wireLastAccount(queryClient)

// ─────────────────────────────────────────────────────────────────────────────
// AsyncStorage Persister
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The most the cache may write, in characters.
 *
 * The whole cache is one AsyncStorage row, and on Android a row over about
 * 2 MB cannot be read back ("Row too big to fit into CursorWindow") — the
 * restore fails and every query starts from nothing. A big album's file list
 * was enough to get there. Kept well under the line.
 */
const ROW_LIMIT = 1_500_000

type PersistedQuery = { queryKey: readonly unknown[]; state: { data?: unknown } }
type Persisted = { clientState: { queries: PersistedQuery[] } }

/**
 * Only the first page of a paged list goes to disk.
 *
 * It is all a cold start draws before refetching, and the rest is what made
 * an album or a long thread outgrow the row. Paging carries on from page one.
 */
function firstPageOnly(query: PersistedQuery): PersistedQuery {
  const data = query.state.data as { pages?: unknown[]; pageParams?: unknown[] } | undefined
  if (!data || !Array.isArray(data.pages) || data.pages.length <= 1) return query
  return {
    ...query,
    state: {
      ...query.state,
      data: { ...data, pages: data.pages.slice(0, 1), pageParams: (data.pageParams ?? []).slice(0, 1) },
    },
  }
}

function serializeForDisk(client: unknown): string {
  const persisted = client as Persisted
  const queries = persisted.clientState.queries.map(firstPageOnly)
  let text = JSON.stringify({ ...persisted, clientState: { ...persisted.clientState, queries } })
  if (text.length <= ROW_LIMIT) return text

  // Still too big: the largest go first, until it fits. A smaller cache is a
  // slower first screen; an unreadable one is no cache at all.
  const sized = queries
    .map((query) => ({ query, size: JSON.stringify(query).length }))
    .sort((a, b) => b.size - a.size)
  let over = text.length - ROW_LIMIT
  const dropped = new Set<PersistedQuery>()
  for (const { query, size } of sized) {
    if (over <= 0) break
    dropped.add(query)
    over -= size
  }
  text = JSON.stringify({
    ...persisted,
    clientState: { ...persisted.clientState, queries: queries.filter((q) => !dropped.has(q)) },
  })
  return text
}

export const asyncStoragePersister = createAsyncStoragePersister({
  storage: AsyncStorage,
  // Key used to store the cache
  key: 'REACT_QUERY_OFFLINE_CACHE',
  // How often, at most, the cache is written. Each write turns the whole
  // cache into text on the thread that answers taps, and anything changing in
  // any query asks for one. At a second apart, a busy screen on an older phone
  // (an upload landing files in an album, the feed paging) was doing that
  // back to back. What a longer gap costs is the last few seconds of cache if
  // the app is killed, all of which is read again from the server on launch.
  throttleTime: 5000,
  serialize: serializeForDisk,
  deserialize: (data) => JSON.parse(data),
})

/**
 * Deletes the cache saved on the phone. For every way out of a session, right
 * after the cache in memory is emptied.
 *
 * Emptying it in memory alone left the saved copy as it was until the next
 * write, which the throttle above holds back for up to five seconds. An app
 * closed in that window opened next time on the last account's albums and
 * chats, for whoever signed in. The saved cache has no owner to check, so it
 * has to go with the session. The next write, if one is still to come, saves
 * what is in memory now, which no longer holds any of it.
 */
export function forgetPersistedCache(): void {
  void Promise.resolve(asyncStoragePersister.removeClient()).catch(() => {})
}

// ─────────────────────────────────────────────────────────────────────────────
// Persist Options
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Bump this when a cached response's shape changes.
 *
 * The persisted cache outlives an app update, so a payload that changed
 * server-side meets client code expecting the old one. Renaming a price field
 * did exactly that: phones kept a catalogue on disk and priced Freelance at
 * ₱25 — the old amount — for a day after the change. Changing the buster
 * throws the whole persisted cache away on next launch.
 */
/*
 * Bumped to throw away caches written by the buggy predicate above. Phones
 * that already stored a pending query would otherwise keep rehydrating it and
 * keep hanging — the fix has to invalidate what the bug wrote, not just stop
 * writing more.
 */
/*
 * Bumped for showcases: the payload gained a maker (the byline), a like count,
 * a comment count, and pieces that say whether they are a photograph or a
 * film. It had not been touched since the workspaces redesign, so phones were
 * drawing showcases saved before any of that — and a byline read off one of
 * them threw, which took the whole app down until the screen learned to catch
 * it. Bump this in the same commit as a payload change, not after one.
 */
// v6: showcases gained unpublishedAt, and a maker's handle can now be null for
// an unpublished profile.
// v7: the job board is paged, and a saved board has no pages.
// v8: the chat list and threads are paged, and a saved thread has no pages;
// so are a post's comments and a profile's work.
// v9: a support thread's messages carry their files, and its ticket a rating.
// v10: Nearby places people by their address's city. A saved list said
// "turn on sharing" to almost everyone, and a saved status had no idea what
// placed them; both would show for a moment on the first launch after.
// v14: Nearby names the town, not only the province, and says how closely it
// knows where you are. A saved list showed "about 1 km" for a whole province.
// v15: messages carry edits, reactions and Forwarded; chats carry pinned,
// archived and marked unread, and the list a count of what is archived.
// v16: messages can be cards (album photos, bookings, job posts, posts,
// packages, dates), and an album link preview carries blurred stand-ins.
// v17: crew chats. Chats carry About, admins, who can add people and what made
// them (a workspace or a job), messages can be notices and carry when they
// were pinned, and people carry admin, joined and roles.
// v18: messages can carry photos and a file from somebody's device, with
// their attachments; storage counts what you sent in chats.
// v19: messages can be voice notes, and attachments carry a length and a
// waveform.
// v20: feed posts carry who liked them and the end of their conversation, and
// comments carry what they answer and their likes.
const CACHE_VERSION = 'v20-feed-home'

/**
 * Never written to disk, whatever their staleTime says.
 *
 * Matched against the real key each hook uses — `['me', 'usage']` is the
 * quota reading, not `['usage']`, and a guess would have silently kept
 * persisting it.
 */
function isPerishable(queryKey: readonly unknown[]): boolean {
  const [root, second] = queryKey
  // Auth, for security: the session is not kept in the cache. The one thing
  // kept is who is signed in (lib/last-account), beside the tokens and gone
  // with them, so a launch with no connection still opens.
  if (root === 'auth') return true
  // Prices and what the current plan is. Showing a stale price is not a
  // cosmetic problem: somebody who reads ₱25 can reasonably expect to pay ₱25.
  // Both are small and quick to fetch, so there is nothing to gain by keeping
  // them on disk.
  if (root === 'plans' || root === 'billing') return true
  // ['me', 'usage'] — the plan and its limits.
  if (root === 'me' && second === 'usage') return true
  // The year clip: signed links that lapse, and a half-megabyte picture.
  if (root === 'me' && second === 'year-wrap') return true
  // A client link opens an album to whoever holds it, so it is asked for each
  // time and never left on the disk.
  if (root === 'albums' && second === 'share') return true
  // Everyone's feed is the one worth opening to. Each kind of work, person and
  // "since" is a key of its own, and nobody comes back to those tomorrow.
  if (root === 'feed' && second === 'pages') {
    return queryKey[2] !== 'everyone' || queryKey.slice(3).some(Boolean)
  }

  /*
   * Filtered job searches.
   *
   * Every distinct filter is its own key, so typing a city produces one per
   * debounce — persisting them fills AsyncStorage with searches nobody will
   * repeat. The unfiltered board is the one worth keeping on disk, and it is
   * the one that makes the screen look instant on a cold start.
   */
  if (root === 'jobs' && second === 'list') {
    const params = queryKey[2] as { roles?: unknown[]; location?: string } | undefined
    const filtered = Boolean(params?.location) || Boolean(params?.roles?.length)
    if (filtered) return true
  }
  return false
}

export const persistOptions = {
  persister: asyncStoragePersister,
  maxAge: CACHE_MAX_AGE,
  buster: CACHE_VERSION,
  // Only persist successful queries
  dehydrateOptions: {
    shouldDehydrateQuery: (query: any) => {
      /*
       * Successful queries only.
       *
       * This used to exclude just errors, which meant a query that was still
       * in flight when the app went to the background was written to disk as
       * *pending*. On the next launch React Query rehydrates that as a pending
       * query with no fetch behind it, so it hangs until the 20s client
       * timeout and then reports "a query that was dehydrated as pending ended
       * up rejecting". On screen that is a spinner that turns for twenty
       * seconds and then gives up.
       *
       * React Query's own default is success-only for exactly this reason;
       * the custom predicate replaced it and lost that.
       */
      if (query.state.status !== 'success') return false
      if (isPerishable(query.queryKey)) return false
      return true
    },
  },
}