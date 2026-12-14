import { api } from '../client';

/**
 * From the computer (phone editor round 2, part 4): a shoot in the desktop
 * Photo editor's Library, also edited on the phone. The computer makes it and
 * uploads a 2048 px editing copy of each photo (scope 'shoots'); the phone
 * edits the copies through photoEditsApi, keyed by `key`, and picks and stars
 * them here. The computer asks `changes` for both. The RAWs stay on the
 * computer.
 */
export interface ShootShare {
  id: string;
  name: string;
  /** The computer it lives on, as that computer names itself. */
  computer: string | null;
  photoCount: number;
  createdAt: string;
  updatedAt: string;
}

/** -1 rejected, 0 neither, 1 picked: the Library's own flag. */
export type ShootFlag = -1 | 0 | 1;

export interface ShootItem {
  /** The photo's id in the computer's catalog. */
  localId: number;
  /** The editing copy: a user file, edited through photoEditsApi. */
  key: string;
  /** The original's file name on the computer. */
  name: string;
  /** When it was taken, as the camera wrote it. */
  taken: string | null;
  width: number | null;
  height: number | null;
  flag: ShootFlag;
  rating: number;
  /** When the phone last changed the flag or stars; null if it never has. */
  marksAt: string | null;
  /** When the copy's edit last changed; null for none. */
  editedAt: string | null;
  url: string | null;
  thumbnailUrl: string | null;
}

export interface ShootItemInput {
  localId: number;
  key: string;
  name: string;
  taken?: string | null;
  width?: number | null;
  height?: number | null;
  flag?: ShootFlag;
  rating?: number;
}

export interface ShootChanges {
  /** Every photo's edit time, with the recipe when it changed after `since`. */
  edits: { localId: number; key: string; updatedAt: string | null; recipe?: Record<string, unknown> }[];
  /** Picks and stars the phone changed after `since`. */
  marks: { localId: number; flag: ShootFlag; rating: number; marksAt: string }[];
  /** The server's clock: the next call's `since`. */
  now: string;
}

/** Photos one call may add or take away. */
export const SHOOT_ITEMS_PER_CALL = 500;

export const shootsApi = {
  list(): Promise<ShootShare[]> {
    return api.get<ShootShare[]>('/shoots');
  },

  create(name: string, computer?: string | null): Promise<ShootShare> {
    return api.post<ShootShare>('/shoots', { body: { name, ...(computer ? { computer } : {}) } });
  },

  update(id: string, changes: { name?: string; computer?: string }): Promise<ShootShare> {
    return api.patch<ShootShare>(`/shoots/${encodeURIComponent(id)}`, { body: changes });
  },

  /** Stops editing it on the phone: every copy, and its edit on Virgo, is deleted. */
  remove(id: string): Promise<{ deleted: number }> {
    return api.delete<{ deleted: number }>(`/shoots/${encodeURIComponent(id)}`);
  },

  items(id: string): Promise<ShootItem[]> {
    return api.get<ShootItem[]>(`/shoots/${encodeURIComponent(id)}/items`);
  },

  /** Adds photos, or replaces their copies. At most SHOOT_ITEMS_PER_CALL. */
  putItems(id: string, items: ShootItemInput[]): Promise<{ saved: number; replaced: number }> {
    return api.post<{ saved: number; replaced: number }>(`/shoots/${encodeURIComponent(id)}/items`, { body: { items } });
  },

  /** Takes photos off the phone. At most SHOOT_ITEMS_PER_CALL. */
  removeItems(id: string, localIds: number[]): Promise<{ removed: number }> {
    return api.post<{ removed: number }>(`/shoots/${encodeURIComponent(id)}/items/remove`, { body: { localIds } });
  },

  /** The phone picks, rejects or stars a photo. */
  setMarks(id: string, localId: number, marks: { flag?: ShootFlag; rating?: number }) {
    return api.patch<{ localId: number; flag: ShootFlag; rating: number; marksAt: string }>(
      `/shoots/${encodeURIComponent(id)}/items/${localId}`,
      { body: marks },
    );
  },

  changes(id: string, since: string | null): Promise<ShootChanges> {
    return api.get<ShootChanges>(`/shoots/${encodeURIComponent(id)}/changes`, { query: since ? { since } : {} });
  },
};
