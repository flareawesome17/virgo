import { Controller, Get, Logger, Param, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Public } from '../../auth/public.decorator';
import { visitorOf } from '../../common/client-address';
import {
  DownloadAllowanceService,
  filesReached,
  isResumedRange,
  rangeStart,
} from '../../quota/download-allowance.service';
import { clientGone } from '../../storage/client-gone';
import { DownloadCacheService } from '../../storage/download-cache.service';
import { contentDisposition, safeFileStem } from '../../storage/download-names';
import { DownloadSlotsService, type ReleaseSlot } from '../../storage/download-slots.service';
import { streamZip } from '../../storage/zip';
import {
  ZipCacheService,
  ZipQueueFullError,
  type ZipEntry,
  type ZipFile,
} from '../../storage/zip-cache.service';
import {
  renderDownloadsPaused,
  renderLinkUnavailable,
  renderZipFailed,
  renderZipPreparing,
  renderZipReady,
} from './client-gallery.template';
import { isInAppBrowser } from './in-app-browser';
import { ShareDownloadsService } from './share-downloads.service';

/**
 * How long the gallery's own script is kept waiting for one of its visitor's
 * other downloads to finish.
 *
 * It gives up on a file it has heard nothing of for 45 seconds (FIRST_MS in
 * the template). This leaves twenty of them, which is how long one try at
 * storage may take.
 */
const PAGE_WAITS_MS = 25_000;

/**
 * What became of a file the host was asked to send: 'sent' (or nobody was
 * left to send it to), 'unsent' when it could not, and 'busy' when its
 * visitor has as many running as they may.
 */
type Served = 'sent' | 'unsent' | 'busy';

/**
 * Public: everything a client downloads through a link.
 *
 * Apart from PublicAlbumController because this is what the download workers
 * serve (docs/DOWNLOAD_WORKERS.md). The API has it too, for when no worker
 * answers and where there are none. The balancer sends a request here by its
 * address, so a new route here needs its pattern in
 * deployment/downloads/nginx.conf.
 *
 * Unauthenticated by design, like the page: the token is the credential.
 */
@Controller('s')
export class PublicDownloadsController {
  private readonly logger = new Logger(PublicDownloadsController.name);

  constructor(
    private readonly share: ShareDownloadsService,
    private readonly cache: DownloadCacheService,
    private readonly zips: ZipCacheService,
    private readonly allowance: DownloadAllowanceService,
    private readonly slots: DownloadSlotsService,
  ) {}

  /**
   * Every file the link covers, as one streamed zip.
   *
   * Streamed, never assembled. A wedding delivery is routinely several
   * gigabytes; building that in memory or on disk first would hold the whole
   * album in the container for the length of the download and fall over on
   * the second client who clicked at the same time. Objects are pulled from
   * B2 one at a time and piped straight out, so memory stays flat regardless
   * of album size.
   *
   * Stored, not deflated. JPEG, H.264 and AAC are already compressed —
   * deflate would spend real CPU per byte to save approximately none.
   *
   * No Content-Length is possible for a stream like this, so the browser
   * shows an indeterminate progress bar. That is the accepted cost of not
   * buffering; the alternative is making the client wait with no feedback at
   * all while the server assembles gigabytes.
   */
  @Public()
  // The page refreshes every few seconds while a zip builds, and a download
  // manager opens several connections; the expensive part is queued, not this.
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  // No file extension in the address, on purpose: Cloudflare treats a path
  // ending in .zip as a static file it may cache, and sends range requests for
  // it down its origin-range path, which stalled and reset resumed downloads
  // of a 1 GB album. Like the single-file route, this one passes straight
  // through; Content-Disposition still saves it as a .zip.
  @Get(':token/zip')
  async downloadAll(
    @Param('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const { albumName, files, ownerId } = await this.share.filesForDownload(token);

    if (files.length === 0) {
      res.status(404).json({ message: 'Nothing to download' });
      return;
    }
    await this.serveZip(req, res, ownerId, `${safeFileStem(albumName)}.zip`, files);
  }

  /** The old address of "Download all", still in open galleries and old messages. */
  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':token/download.zip')
  legacyDownloadAll(@Param('token') token: string, @Req() req: Request, @Res() res: Response) {
    this.moved(res, req, `/s/${encodeURIComponent(token)}/zip`);
  }

  /** Sends a client on to a zip's new address, keeping the query. */
  private moved(res: Response, req: Request, path: string): void {
    const url = req.url ?? '';
    const q = url.indexOf('?');
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, q >= 0 ? `${path}${url.slice(q)}` : path);
  }

  /**
   * One zip, built on this host's disk first and then sent as an ordinary
   * file, so it has a length and honours Range: Chrome's Resume and download
   * managers work, and a storage hiccup costs a retry instead of the whole
   * download. While it is being built the address answers with a page that
   * refreshes itself (or a 503 with Retry-After to a client that is not a
   * browser). Once it is ready the same address answers with the file, except
   * to the waiting page's own refresh (`?wait`), which gets a page with a
   * Download button instead.
   */
  private async serveZip(
    req: Request,
    res: Response,
    ownerId: string,
    zipName: string,
    files: ZipFile[],
  ): Promise<void> {
    // A resume of a download already under way is never refused; the zip's
    // first file going out is what marks one as under way.
    if (!(await this.allowance.mayDownload(ownerId, req.headers.range, files[0]?.key))) {
      this.downloadsPaused(res);
      return;
    }
    // Left while that was looked up. Their 'close' has been and gone, so
    // nothing below that waits for it (the hold on the zip) would be let go.
    if (res.destroyed) return;
    if (!this.zips.enabled) {
      // Streamed from the start, so what has gone out is the files from the
      // first one on.
      this.allowance.meter(ownerId, res, (sent) => filesReached(files, 0, sent));
      await streamZip(
        res,
        zipName,
        files,
        async (key) => (await this.cache.open(key)).stream,
        this.logger,
        { reopen: (key, from) => this.cache.openFrom(key, from) },
      );
      return;
    }

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');

    const query = (req.query ?? {}) as Record<string, unknown>;
    const fromWaitingPage = query.wait !== undefined;
    const tries = Math.min(9, Math.max(0, Math.floor(Number(query.try)) || 0));
    const wantsPage = String(req.headers.accept ?? '').includes('text/html');
    const inApp = isInAppBrowser(req.headers['user-agent']);

    let entry: ZipEntry;
    try {
      entry = await this.zips.request(ownerId, zipName, files);
    } catch (err) {
      if (!(err instanceof ZipQueueFullError)) throw err;
      // Too many zips already waiting: the same answer as a failed build,
      // which the waiting page already retries on its own after a while.
      res.status(503).setHeader('Retry-After', '300');
      if (wantsPage) {
        res.type('html').send(renderZipFailed(tries, inApp));
      } else {
        res.type('text/plain').send('Too many downloads are being prepared. Try again in a few minutes.');
      }
      return;
    }
    // Left while it was being looked for: as above, and more likely here.
    if (res.destroyed) return;
    // How far the last waiting page's ring had filled, so this one fills on
    // from there. Anything that is not 0–100 is ignored.
    const p = Math.floor(Number(query.p));
    const shown = Number.isFinite(p) && p >= 0 && p <= 100 ? p : undefined;

    if (entry.state === 'ready' && wantsPage && fromWaitingPage) {
      res.status(200).type('html').send(renderZipReady(entry.bytes, inApp, shown));
      return;
    }
    if (entry.state === 'ready') {
      const release = this.zips.hold(entry);
      res.on('close', release);
      // A resume starts part way in; the files it reaches are counted from
      // there, and any already counted this month cost nothing again.
      const from = rangeStart(req.headers.range, entry.bytes);
      this.allowance.meter(ownerId, res, (sent) => filesReached(files, from, sent));
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', contentDisposition(zipName));
      await new Promise<void>((resolve) =>
        res.sendFile(entry.path, { dotfiles: 'allow', headers: {} }, (err) => {
          if (err && !res.headersSent) {
            this.logger.warn(`Zip send failed: ${String(err)}`);
            res.status(503).type('text/plain').send('Please try again in a moment.');
          }
          resolve();
        }),
      );
      return;
    }

    if (entry.state === 'failed') {
      res.status(503).setHeader('Retry-After', '60');
      if (wantsPage) res.type('html').send(renderZipFailed(tries, inApp));
      else res.type('text/plain').send('Could not prepare this download. Try again in a minute.');
      return;
    }
    res.status(wantsPage ? 200 : 503).setHeader('Retry-After', '3');
    if (wantsPage) {
      res.type('html').send(renderZipPreparing(await this.zips.progress(entry), tries, inApp, shown));
    } else {
      res.type('text/plain').send(`Preparing ${entry.done}/${entry.total}. Retry shortly.`);
    }
  }

  /**
   * One file, saved under its delivery name.
   *
   * A permanent address that redirects to a storage link signed at click time,
   * so the button never carries an expired or malformed signature. The 302 is
   * never cached: the target changes every hour.
   *
   * `?check` answers only whether it would go ahead: 204, or the same refusal.
   * The gallery asks before it follows the link, so a paused month is a line of
   * text over the photo rather than a page in place of the gallery. Nothing is
   * sent and nothing is counted.
   *
   * `?page` is the gallery's own script fetching the bytes, to hand a phone's
   * photos to its share sheet. It cannot follow a redirect to storage: the
   * page may fetch only from its own address, and the bucket answers no script
   * from there. So where a browser is sent on to storage, the script is told
   * to try again (503), which it does.
   *
   * A visitor with as many downloads running as they may have (see
   * DownloadSlotsService) is one such case: the browser goes to storage at
   * once, and the script waits a while for its turn before it is told that.
   * X-In-Line tells it that is all it was, so that somebody else's films on
   * the same Wi-Fi do not use up its tries and lose the file.
   */
  @Public()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get(':token/files/:fileId/download')
  async downloadOne(
    @Param('token') token: string,
    @Param('fileId') fileId: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    let url: string;
    const query = (req.query ?? {}) as Record<string, unknown>;
    const fromPage = query.page !== undefined;
    try {
      const target = await this.share.downloadTarget(token, fileId);
      // A resume of a download already under way is never refused; see
      // mayDownload. It is still metered below.
      if (!(await this.allowance.mayDownload(target.ownerId, req.headers.range, target.key))) {
        this.downloadsPaused(res);
        return;
      }
      if (query.check !== undefined) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(204).send();
        return;
      }
      const served = await this.serveFromHost(target, res, {
        ranged: typeof req.headers.range === 'string',
        visitor: visitorOf(req),
        waitMs: fromPage ? PAGE_WAITS_MS : 0,
      });
      if (served === 'sent') return;
      // They left while storage was being asked: there is nobody to answer,
      // and nothing was sent to charge for.
      if (res.destroyed) return;
      if (fromPage) {
        if (served === 'busy') res.setHeader('X-In-Line', '1');
        res
          .status(503)
          .setHeader('Retry-After', '5')
          .setHeader('Cache-Control', 'no-store')
          .type('text/plain')
          .send('Please try again in a moment.');
        return;
      }
      // Cache off, failed before any byte, or no place for one more of this
      // visitor's: B2's own signed link still works.
      url = await this.share.downloadLocation(token, fileId);
      // Storage serves those bytes, so nothing passes through to be measured;
      // the whole file is charged when the link is handed out.
      // A segment that starts past byte 0 is the same download continuing (a
      // resume, or one of a download manager's parallel pieces), so only the
      // first piece is charged for the file. Delivered either way: counting
      // it again this month adds nothing.
      if (!isResumedRange(req.headers.range)) {
        void this.allowance.recordSent(target.ownerId, target.sizeBytes);
      }
      void this.allowance.recordDelivered(target.ownerId, [
        { key: target.key, bytes: target.sizeBytes },
      ]);
    } catch (err) {
      this.logger.warn(`Single download refused: ${String(err)}`);
      res
        .status(404)
        .setHeader('Cache-Control', 'no-store')
        .type('html')
        .send(renderLinkUnavailable());
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.redirect(302, url);
  }

  /**
   * The answer to a new download while the gallery's owner has used their
   * month. A page rather than JSON: the client got here by following a link,
   * so this is what their browser shows. 429 because it is a limit that lifts
   * on its own, not a link that has stopped working.
   */
  private downloadsPaused(res: Response): void {
    res
      .status(429)
      .setHeader('Cache-Control', 'no-store')
      .setHeader('X-Robots-Tag', 'noindex, nofollow')
      .type('html')
      .send(renderDownloadsPaused());
  }

  /**
   * Sends one file from this host's disk (filling the cache from B2 on the
   * first request). Writes nothing unless it answers 'sent'. 'busy' is
   * `visitor` having as many reads from storage running as they may, and none
   * of them finishing within `waitMs`.
   * A cache hit is a plain file send, so Range and resume work for free.
   */
  private async serveFromHost(
    {
      key,
      name,
      sizeBytes,
      ownerId,
    }: { key: string; name: string; sizeBytes: number; ownerId: string },
    res: Response,
    { ranged, visitor, waitMs }: { ranged: boolean; visitor: string; waitMs: number },
  ): Promise<Served> {
    if (!this.cache.enabled) return 'unsent';
    // Any of it going out delivers the file.
    const delivered = (sent: number) => (sent > 0 ? [{ key, bytes: sizeBytes }] : []);
    const headers = {
      'Content-Disposition': contentDisposition(name),
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    };
    let release: ReleaseSlot | null = null;
    try {
      const hit = await this.cache.lookup(key);
      if (res.destroyed) return 'sent';
      if (hit) {
        this.allowance.meter(ownerId, res, delivered);
        const failed = await new Promise<Error | undefined>((resolve) =>
          res.sendFile(hit.path, { headers, dotfiles: 'allow' }, resolve),
        );
        // Removed to make room in the moment since it was found: another
        // process does that too. Nothing has gone out yet.
        if (failed && !res.headersSent && !res.destroyed) return 'unsent';
        return 'sent';
      }
      // A first, uncached download is piped from storage and cannot honour a
      // Range. Storage's own signed link can, so hand ranged requests to it
      // rather than answer 200 with the whole file to a resume.
      if (ranged) return 'unsent';
      // Listened for from here, before storage is asked. It can take most of a
      // minute to answer, and a phone that has given up by then has already
      // said so; see clientGone.
      const gone = clientGone(res);
      release = await this.slots.take(visitor, { waitMs, signal: gone });
      if (gone.aborted) return 'sent';
      if (!release) return 'busy';
      const { stream, size } = await this.cache.open(key, { signal: gone });
      if (gone.aborted) {
        stream.destroy();
        return 'sent';
      }
      this.allowance.meter(ownerId, res, delivered);
      res.set(headers);
      res.type('application/octet-stream');
      if (size !== undefined) res.setHeader('Content-Length', String(size));
      stream.on('error', () => res.destroy());
      const closed = new Promise<void>((resolve) => gone.addEventListener('abort', () => resolve()));
      stream.pipe(res);
      await closed;
      // The client left part way (a phone dropping a download that went quiet
      // asks again at once). pipe() only stops feeding a closed response; the
      // read from storage stayed open behind it, paused, holding one of the
      // storage client's connections and a half-written cache file until
      // storage itself gave up on it. Closing it lets go of both.
      if (!stream.readableEnded && !stream.destroyed) stream.destroy();
      return 'sent';
    } catch (err) {
      // Sent already, or nobody left to send it to.
      if (res.headersSent || res.destroyed) return 'sent';
      this.logger.warn(`Host download failed, falling back to storage link: ${String(err)}`);
      return 'unsent';
    } finally {
      release?.();
    }
  }

  /**
   * Only what the client picked, as one zip — the whole album is often tens
   * of gigabytes on mobile data, and the picks are the part they came for.
   */
  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  // No .zip at the end, for the same reason as downloadAll.
  @Get(':token/picks/zip')
  async downloadPicks(
    @Param('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const { albumName, files, ownerId } = await this.share.picksForDownload(token);

    if (files.length === 0) {
      res.status(404).json({ message: 'Nothing picked yet' });
      return;
    }
    await this.serveZip(req, res, ownerId, `${safeFileStem(albumName)}.zip`, files);
  }

  /** The old address of the picks' zip. */
  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':token/picks.zip')
  legacyDownloadPicks(@Param('token') token: string, @Req() req: Request, @Res() res: Response) {
    this.moved(res, req, `/s/${encodeURIComponent(token)}/picks/zip`);
  }
}
