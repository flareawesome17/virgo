/**
 * Profiles people bring (photo-edit/user-profiles.ts), as the desktop app
 * keeps them (/desktop-library/profiles): listed, each baked once on the page
 * when it is first wanted, imported and removed. Nothing anywhere else.
 */
import { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IS_DESKTOP } from '@/lib/desktop';
import type { UserProfileRow } from '@/lib/library/catalog';
import { isVirgoLook, type LookSpec } from '@/lib/photo-edit/looks';
import { bakeProfile, madeFor, type BakedProfile } from '@/lib/photo-edit/user-profiles';

export type { UserProfileRow };

export const userProfilesKey = ['library', 'profiles'] as const;
const HEADERS = { 'X-Virgo-Library': '1' };

export async function loadUserProfiles(): Promise<UserProfileRow[]> {
  const response = await fetch('/desktop-library/profiles', { headers: HEADERS, cache: 'no-store' });
  if (!response.ok) throw new Error('Your profiles couldn’t be read.');
  return ((await response.json()) as { profiles: UserProfileRow[] }).profiles;
}

/** Baked profiles by name and when each was added, so a profile brought again is baked again. */
const baked = new Map<string, Promise<BakedProfile | null>>();

/** A brought profile ready to draw; null if its file can't be read any more. */
export function bakedProfile(row: UserProfileRow): Promise<BakedProfile | null> {
  const key = `${row.name.toLowerCase()}|${row.addedAt}`;
  let found = baked.get(key);
  if (!found) {
    found = fetch(`/desktop-library/profiles?name=${encodeURIComponent(row.name)}`, { headers: HEADERS, cache: 'no-store' })
      .then(async (response) => (response.ok ? bakeProfile(row.name, row.fileName, new Uint8Array(await response.arrayBuffer())) : null))
      .catch(() => null);
    baked.set(key, found);
  }
  return found;
}

/** The brought profile a recipe's `crs.CameraProfile` names, if it's on this computer. */
export function profileNamed(rows: readonly UserProfileRow[], name: unknown): UserProfileRow | null {
  if (typeof name !== 'string' || !name.trim()) return null;
  const wanted = name.trim().toLowerCase();
  return rows.find((row) => row.name.trim().toLowerCase() === wanted) ?? null;
}

/** Whether a brought profile can draw a photo: a .cube any photo, a .dcp a RAW from its own camera. */
export function profileFits(row: UserProfileRow, raw: boolean, make: string | null | undefined, model: string | null | undefined): boolean {
  return row.kind === 'cube' || (raw && madeFor(row.camera, make, model));
}

/**
 * The brought profile a recipe names, baked, for drawing outside the editor
 * (Send, Export, the grid's thumbnails): null when it names none, or one that
 * can't draw this photo, as the editor would draw it.
 */
export async function bakedProfileFor(
  name: unknown,
  raw: boolean,
  make: string | null | undefined,
  model: string | null | undefined,
): Promise<BakedProfile | null> {
  if (!IS_DESKTOP || typeof name !== 'string' || !name.trim() || isVirgoLook(name)) return null;
  const row = profileNamed(await loadUserProfiles().catch(() => []), name);
  return row && profileFits(row, raw, make, model) ? bakedProfile(row) : null;
}

/** A brought profile as the Profile browser lists it. */
export function lookOf(row: UserProfileRow): LookSpec {
  return {
    id: 'user',
    name: row.name,
    label: row.name,
    description:
      row.kind === 'dcp'
        ? `Your camera profile${row.camera ? ` for the ${row.camera}` : ''}, from ${row.fileName}.`
        : `Your look, from ${row.fileName}. On a RAW it is drawn over Standard.`,
    contrast: 1,
    grey: 0.18,
    colour: null,
  };
}

export interface UserProfiles {
  rows: UserProfileRow[];
  /** Brings files in; what went wrong with any that didn't read. */
  importFiles: (files: readonly File[]) => Promise<string[]>;
  remove: (name: string) => Promise<void>;
  busy: boolean;
}

/** The brought profiles, on the desktop app; none anywhere else. */
export function useUserProfiles(): UserProfiles {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: userProfilesKey, queryFn: loadUserProfiles, enabled: IS_DESKTOP, staleTime: 5 * 60_000, retry: false });
  const [busy, setBusy] = useState(false);

  const importFiles = useCallback(
    async (files: readonly File[]) => {
      setBusy(true);
      const problems: string[] = [];
      try {
        for (const file of files) {
          const response = await fetch('/desktop-library/profiles', {
            method: 'POST',
            headers: { ...HEADERS, 'X-Virgo-File-Name': encodeURIComponent(file.name), 'Content-Type': 'application/octet-stream' },
            body: file,
          }).catch(() => null);
          if (!response) problems.push(`${file.name}: Virgo couldn’t be reached.`);
          else if (!response.ok) {
            const body = (await response.json().catch(() => null)) as { message?: string } | null;
            problems.push(`${file.name}: ${body?.message ?? 'It couldn’t be brought in.'}`);
          }
        }
      } finally {
        await queryClient.invalidateQueries({ queryKey: userProfilesKey });
        setBusy(false);
      }
      return problems;
    },
    [queryClient],
  );

  const remove = useCallback(
    async (name: string) => {
      await fetch(`/desktop-library/profiles?name=${encodeURIComponent(name)}`, { method: 'DELETE', headers: HEADERS }).catch(() => null);
      await queryClient.invalidateQueries({ queryKey: userProfilesKey });
    },
    [queryClient],
  );

  const rows = useMemo(() => query.data ?? [], [query.data]);
  return { rows, importFiles, remove, busy };
}

/** The baked forms of `rows`, filled in as each is baked. */
export function useBakedProfiles(rows: readonly UserProfileRow[]): ReadonlyMap<string, BakedProfile> {
  const key = rows.map((row) => `${row.name}|${row.addedAt}`).join('\n');
  const query = useQuery({
    queryKey: [...userProfilesKey, 'baked', key],
    queryFn: async () => {
      const out = new Map<string, BakedProfile>();
      for (const row of rows) {
        const profile = await bakedProfile(row);
        if (profile) out.set(row.name.toLowerCase(), profile);
      }
      return out;
    },
    enabled: IS_DESKTOP && rows.length > 0,
    staleTime: Infinity,
    gcTime: 10 * 60_000,
  });
  return query.data ?? EMPTY;
}

const EMPTY: ReadonlyMap<string, BakedProfile> = new Map();
