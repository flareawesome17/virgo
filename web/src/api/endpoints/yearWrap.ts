import { api } from '../client';

/** One photograph in the year clip. */
export interface YearPhoto {
  fileKey: string;
  /** The largest ready copy a screen needs, or the thumbnail when there is none. */
  url: string;
  thumbUrl: string;
  blurDataUrl: string | null;
  width: number | null;
  height: number | null;
}

/**
 * GET /me/year-wrap/2026: somebody's own year, for the clip on Home.
 *
 * Counts are of what the account still has. Money is never in here, and
 * neither is a client: `people` are other Virgo accounts this one worked with.
 */
export interface YearWrap {
  year: number;
  /** The month they joined, for somebody who joined in the year's last month; else null. */
  joinedMonth: number | null;
  photos: number;
  films: number;
  /** Albums with at least one client link made this year. */
  albumsSent: number;
  people: {
    total: number;
    /** Up to six, the ones with a photo first. */
    faces: { id: string; name: string; avatarUrl: string | null }[];
  };
  /** Null when everything was taken in one month: there is nothing to compare. */
  topMonth: { month: number; photos: number; pictures: YearPhoto[] } | null;
  biggestAlbum: { name: string; items: number; picture: YearPhoto | null } | null;
  /**
   * What the clip is made of, at most 24, best first: photographs already on
   * the profile, then album covers. The first five are what gets shared until
   * somebody changes them.
   */
  choices: YearPhoto[];
}

/** How many photographs the shared picture holds. */
export const YEAR_PICKS = 5;

export const yearWrapApi = {
  /** 404 from a server without it, and again once it is over (16 January). */
  get(): Promise<YearWrap> {
    return api.get<YearWrap>('/me/year-wrap/2026');
  },

  /** The picture with these photographs, drawn by the server: a JPEG, 1080 x 1350. */
  picture(fileKeys: string[]): Promise<{ base64: string; contentType: string }> {
    return api.post('/me/year-wrap/2026/picture', { body: { fileKeys } });
  },

  /** Posts that picture to the feed, for everyone on Virgo. */
  share(body: { fileKeys: string[]; caption?: string }): Promise<{ showcaseId: string }> {
    return api.post('/me/year-wrap/2026/share', { body });
  },
};
