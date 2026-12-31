import { ForbiddenException } from '@nestjs/common';
import type { DatabaseService } from '../../database/database.service';
import { safeFileStem } from '../../storage/download-names';
import { LIVE_ALBUM } from '../../workspaces/live-workspace';
import type { LinkScope, MediaKind, SharePurpose } from './album-share.service';

/*
 * What every way through a client link starts with: finding the link, keeping
 * to the part of the album it shows, and naming the files. Shared by the page
 * (AlbumShareService) and the downloads (ShareDownloadsService), which run in
 * different processes.
 */

/** A live link as the public routes read it: the link, its album, and its part. */
export interface LinkRef {
  id: string;
  album_id: string;
  user_id: string;
  name: string;
  description: string | null;
  media_kinds: MediaKind[];
  purpose: SharePurpose;
  picks_sent_at: Date | null;
  scope: LinkScope;
  section_id: string | null;
  section_name: string | null;
}

/**
 * The condition that keeps a query to the part of the album a link shows,
 * for user_files (or a select from it) aliased `f`. Appends what it needs to
 * `params`. Nothing for a whole-album link.
 *
 * Every query that reads files through a link takes it — the page, picks,
 * single downloads and the zip — so a part link cannot be widened through
 * any of them. Positions are still counted across the album before it
 * applies, so a file has one name in every link: frame 57 is "- 057" in
 * the album's link and in a link to its section.
 */
export function partSql(link: LinkRef, f: string, params: unknown[]): string {
  if (link.scope === 'section') {
    params.push(link.section_id);
    return ` and ${f}.section_id = $${params.length}`;
  }
  if (link.scope === 'files') {
    params.push(link.id);
    return ` and exists (select 1 from album_share_link_files lf
                          where lf.link_id = $${params.length} and lf.file_key = ${f}.key)`;
  }
  return '';
}

/** What the page and the zip call what a link shows. */
export function titleOf(link: LinkRef): string {
  if (link.scope === 'section' && link.section_name) return `${link.name} - ${link.section_name}`;
  if (link.scope === 'files') return `${link.name} - selection`;
  return link.name;
}

/**
 * A live link, or the one refusal.
 *
 * Shared by the page and the zip so a revoked token cannot still be
 * downloadable through the other route — two copies of this query is two
 * chances for the expiry rule to drift.
 */
export async function findLink(db: DatabaseService, token: string): Promise<LinkRef> {
  const link = await db.queryOne<LinkRef>(
    `select l.id, l.album_id, l.user_id, l.media_kinds, l.purpose, l.picks_sent_at,
            l.scope, l.section_id, s.name as section_name,
            a.name, a.description
       from album_share_links l
       join albums a on a.id = l.album_id
       left join album_sections s on s.id = l.section_id
      where l.token = $1
        and l.revoked_at is null
        and (l.expires_at is null or l.expires_at > now())
        -- Off while it or its workspace is in Recently deleted, back on restore.
        and ${LIVE_ALBUM('a')}`,
    [token],
  );

  // Same error whether the token never existed, was revoked or expired —
  // distinguishing them would confirm which tokens are real.
  if (!link) throw new ForbiddenException('This link is no longer available');
  return link;
}

/**
 * Sequential names for delivered files: "Reyes Wedding - 007.jpg".
 *
 * Sequential numbering is what a delivery gallery wants: a client who
 * downloads 200 photos gets them in the order they were shown, rather than a
 * pile of IMG_4821.JPG, and the album name is on every file once it leaves the
 * zip.
 *
 * `index` is the file's place in the whole link, oldest first — never its
 * place on a page. Numbering per page named the first photograph of every
 * page "- 001", so two downloads from one gallery overwrote each other and
 * neither matched the name the same file had inside the zip.
 *
 * The extension is the key's, except for a HEIC stored as a JPEG
 * (src/storage/heic/): its key still ends in .heic, and a JPEG saved under
 * that name is one no phone would open.
 */
export function deliveryName(
  albumName: string,
  index: number,
  key: string,
  contentType?: string | null,
): string {
  let ext = /\.([a-z0-9]{1,5})$/i.exec(key)?.[1]?.toLowerCase() ?? 'bin';
  if (contentType === 'image/jpeg' && (ext === 'heic' || ext === 'heif' || ext === 'hif')) ext = 'jpg';
  return `${safeFileStem(albumName)} - ${String(index + 1).padStart(3, '0')}.${ext}`;
}
