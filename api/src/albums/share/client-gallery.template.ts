import { FAVICON_LINK } from './client-favicon';
import { FILM_ICON_URL } from './client-film-icon';
import { DOWNLOADS_PAUSED_MESSAGE } from '../../quota/download-allowance.service';
import type { PublicAlbumView } from './album-share.service';
import { DELIVERY_PALETTE as P } from './client-palette';

function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function safeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * The page's colours, from design/tokens.json by way of client-palette.ts.
 *
 * Every piece of secondary text on the dark header panel was white at 40–52%
 * — 3.2 to 4.0 : 1 — and the "Download all" button put white on a terracotta
 * it met at 4.1 : 1. These all clear 4.5 : 1 now.
 */
const PAGE_STYLE = `
  :root { color-scheme:light dark; --paper:${P.light.paper}; --ink:${P.light.ink}; --muted:${P.light.muted}; --line:${P.light.line}; --accent:${P.light.accent}; --accent-ink:${P.light.accentInk}; --panel:${P.panel}; --panel-ink:${P.panelInk}; --panel-muted:${P.panelMuted}; --panel-accent:${P.panelAccent}; }
  @media (prefers-color-scheme:dark) { :root { --paper:${P.dark.paper}; --ink:${P.dark.ink}; --muted:${P.dark.muted}; --line:${P.dark.line}; --accent:${P.dark.accent}; --accent-ink:${P.dark.accentInk}; } }
  * { box-sizing:border-box; }
  html { scroll-behavior:smooth; }
  body { margin:0; background:var(--paper); color:var(--ink); font:15px/1.5 ui-sans-serif,system-ui,sans-serif; }
  button,input,select { font:inherit; }
  button,a { -webkit-tap-highlight-color:transparent; }
  button:focus-visible,a:focus-visible,input:focus-visible { outline:2px solid var(--accent); outline-offset:3px; }
  .sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
  /* The page's own display rules (.round is a grid, .more a block) outrank the
     browser's rule for [hidden], so without this nothing the script hides —
     the viewer's download button on a portfolio link, the pick heart, Load
     more — would actually disappear. */
  [hidden] { display:none !important; }
  @media (prefers-reduced-motion:reduce) { *,*::before,*::after { scroll-behavior:auto!important; animation:none!important; transition:none!important; } }
`;

const DOWNLOAD_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>';

/**
 * Why a download does nothing inside Messenger, Facebook and the like, and
 * what to do instead. Shown on the gallery and on every page of a zip.
 */
const IN_APP_NOTE =
  '<b>To download, open this page in your phone\'s browser.</b> Messenger and Facebook can\'t save files — tap the &#8943; menu and choose <b>Open in Safari</b> or <b>Open in Chrome</b>.';

/**
 * A full page with one message on it, for the routes a client reaches by
 * following a link rather than through the gallery's own script. Arguments
 * are trusted constants, not user input. `extra` goes under the message: a
 * button, a note.
 */
function renderNotice(
  title: string,
  icon: string,
  heading: string,
  body: string,
  extra = '',
  /** Drawn instead of the icon's tile: the zip pages' progress ring. */
  mark?: string,
): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">${FAVICON_LINK}<title>${title}</title><style>${PAGE_STYLE}
  main{min-height:100dvh;display:grid;place-items:center;padding:32px}.empty{text-align:center;max-width:34rem}.mark{display:grid;place-items:center;width:64px;height:64px;margin:0 auto 22px;border-radius:22px;background:color-mix(in srgb,var(--line) 72%,transparent)}.mark svg{width:27px;fill:none;stroke:var(--muted);stroke-width:1.5}h1{margin:0;font-size:25px;letter-spacing:-.035em}p{margin:12px auto 0;color:var(--muted);max-width:42ch}footer{margin-top:30px;color:var(--muted);font-size:12px}
  .btn{display:inline-flex;align-items:center;gap:8px;min-height:48px;margin-top:22px;padding:0 24px;border-radius:999px;background:var(--accent);color:var(--accent-ink);text-decoration:none;font-weight:600}.btn svg{width:18px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}.btn:hover{filter:brightness(1.06)}
  .note{margin:20px auto 0;max-width:40ch;padding:10px 14px;border-radius:12px;background:#fff4e5;color:#5c3b00;border:1px solid #f0c987;font-size:14px;line-height:1.4}${mark ? RING_STYLE : ''}
  </style></head><body><main><div class="empty">${mark ?? `<div class="mark">${icon}</div>`}<h1>${heading}</h1><p>${body}</p>${extra}<footer>Shared with Virgo</footer></div></main></body></html>`;
}

/**
 * Where a zip page sends the client next. Both zip routes end in `/zip` (the
 * album's at /s/:token/zip, the picks' at /s/:token/picks/zip), so a bare
 * relative `zip` is always the route the page came from. `wait` tells the
 * route the page asked by itself, not the client.
 */
function zipRefresh(seconds: number, tries: number, shown?: number): string {
  let url = tries > 0 ? `zip?wait=1&amp;try=${tries}` : 'zip?wait=1';
  if (shown !== undefined) url += `&amp;p=${shown}`;
  return `<meta http-equiv="refresh" content="${seconds};url=${url}">`;
}

/** How often the waiting page asks again, in seconds. */
const ZIP_REFRESH_SECONDS = 3;

/** The ring: an 88 px circle drawn with a 6 px stroke, inside the viewBox. */
const RING_R = 40;
const RING_LENGTH = 2 * Math.PI * RING_R;

/** One turn of the waiting spinner. */
const SPIN_MS = 1400;

/** Where the ring's arc stops for `pct`: the dash offset that leaves it showing. */
const ringOffset = (pct: number) => (RING_LENGTH * (1 - pct / 100)).toFixed(2);

/**
 * The waiting page's progress ring, which carries on across its refreshes.
 *
 * The page reloads every few seconds, so an animation inside it starts again
 * from nothing each time. Instead each refresh says how far the last page's
 * ring had got (`?p=`), and this page fills from there to where the build is
 * now, linearly, over the time until the next refresh: page after page, it
 * reads as one ring filling up. No script, so it works wherever the meta
 * refresh does, and reduced motion (PAGE_STYLE) shows it standing still.
 *
 * `pct` null is "no figure yet" — queued behind other downloads, or nothing
 * written — and draws an arc going round instead. Its turn is phased off the
 * server's clock (a negative delay), so it does not jump back to twelve
 * o'clock on every refresh. The percentage in the middle is plain text: it
 * changes once per page rather than counting, since numbers moving at a
 * different speed from the ring read as the screen shaking.
 */
function progressRing(options: {
  pct: number | null;
  /** Where the previous page left it; the ring fills from here. */
  from?: number;
  /** How long this page shows it, so the fill ends as the next one loads. */
  durationMs: number;
  label: string;
  /** In the middle instead of the percentage. */
  center?: string;
  now?: number;
}): string {
  const { pct, durationMs, label, center } = options;
  const geometry = `<circle class="track" cx="44" cy="44" r="${RING_R}"/>`;
  if (pct === null) {
    const delay = ((options.now ?? Date.now()) % SPIN_MS) / 1000;
    return `<div class="ring" role="progressbar" aria-label="${esc(label)}"><svg class="spin" viewBox="0 0 88 88" aria-hidden="true">${geometry}<circle class="arc" cx="44" cy="44" r="${RING_R}"/></svg><span class="mid">${center ?? DOWNLOAD_ICON}</span></div>
  <style>.ring .spin{animation:ring-spin ${SPIN_MS}ms linear -${delay.toFixed(3)}s infinite}.ring .arc{stroke-dasharray:${(RING_LENGTH / 4).toFixed(2)} ${RING_LENGTH.toFixed(2)}}@keyframes ring-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}</style>`;
  }
  const from = Math.min(options.from ?? pct, pct);
  return `<div class="ring" role="progressbar" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><svg viewBox="0 0 88 88" aria-hidden="true">${geometry}<circle class="arc fill" cx="44" cy="44" r="${RING_R}"/></svg><span class="mid">${center ?? `<b>${pct}%</b>`}</span></div>
  <style>.ring .fill{stroke-dasharray:${RING_LENGTH.toFixed(2)};stroke-dashoffset:${ringOffset(pct)};animation:ring-fill ${durationMs}ms linear both}@keyframes ring-fill{from{stroke-dashoffset:${ringOffset(from)}}to{stroke-dashoffset:${ringOffset(pct)}}}</style>`;
}

/** The ring's look; the motion is in each ring's own style. */
const RING_STYLE = `
  .ring{position:relative;width:96px;height:96px;margin:0 auto 22px}.ring svg{display:block;width:96px;height:96px;transform:rotate(-90deg)}
  .ring circle{fill:none;stroke-width:6}.ring .track{stroke:color-mix(in srgb,var(--line) 85%,transparent)}.ring .arc{stroke:var(--accent);stroke-linecap:round}
  .ring .spin{transform-origin:50% 50%}
  .ring .mid{position:absolute;inset:0;display:grid;place-items:center}.ring .mid b{font-size:19px;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
  .ring .mid svg{width:26px;height:26px;transform:none;fill:none;stroke:var(--muted);stroke-width:1.5}.ring .done{display:grid}.ring .done svg{stroke:var(--accent);stroke-width:1.8}
`;

const inAppNote = (inApp: boolean) => (inApp ? `<div class="note" role="note">${IN_APP_NOTE}</div>` : '');

const LOCK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8h-1V6a5 5 0 0 0-10 0v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2z"/></svg>';

export function renderLinkUnavailable(): string {
  return renderNotice(
    'Link unavailable',
    LOCK_ICON,
    'This link is no longer available',
    'It may have been turned off or replaced. Ask the person who shared it for an up-to-date link.',
  );
}

/**
 * What a client sees on a download link while the gallery's owner is over
 * their monthly download allowance. The gallery itself still opens; only new
 * downloads are paused. Says nothing about the owner's plan or usage.
 */
export function renderDownloadsPaused(): string {
  return renderNotice(
    'Downloads paused',
    DOWNLOAD_ICON,
    'Downloads are paused',
    DOWNLOADS_PAUSED_MESSAGE,
  );
}

/** What the waiting page is told about a zip; see ZipCacheService.progress. */
export interface ZipPageProgress {
  done: number;
  total: number;
  bytes: number;
  totalBytes?: number;
  position: number;
  etaSeconds?: number;
}

/**
 * What a client sees on a download link while the zip is still being put
 * together on the server. Refreshes itself, and turns into renderZipReady
 * when the zip is done: the download then starts from a tap, so the client
 * is never left looking at "Preparing" while the file quietly arrives.
 * `tries` carries the count of automatic retries through (see renderZipFailed).
 */
export function renderZipPreparing(
  progress: ZipPageProgress,
  tries = 0,
  inApp = false,
  /** The percentage the previous page's ring showed (`?p=`), if it showed one. */
  shown?: number,
  now = Date.now(),
): string {
  const { done, total, bytes, totalBytes, position, etaSeconds } = progress;
  // Never 100 here: the last percent is the ready page's to show. Nothing
  // yet, or waiting in line, spins rather than drawing an empty ring.
  const fraction = totalBytes ? bytes / totalBytes : total > 0 ? done / total : 0;
  const pct = position > 0 ? null : Math.min(99, Math.floor(fraction * 100)) || null;
  const eta =
    etaSeconds === undefined
      ? ''
      : etaSeconds < 90
        ? ' About a minute left.'
        : ` About ${Math.round(etaSeconds / 60)} minutes left.`;
  const status =
    position > 0
      ? `Other downloads are being prepared first. You are number ${position} in line.`
      : totalBytes
        ? `${Math.min(99, Math.floor((bytes / totalBytes) * 100))}% done: ${esc(bytesLabel(bytes))} of ${esc(bytesLabel(totalBytes))}.${eta}`
        : `${done} of ${total} files so far.${eta}`;
  const body = `${status} This page refreshes by itself and gives you the download button when it is ready. You can switch apps: come back within half an hour and it carries on.`;
  const ring = progressRing({
    pct,
    from: shown,
    // A little short of the refresh, so it is still before the next page
    // paints and the hand-over has nothing left to catch up.
    durationMs: ZIP_REFRESH_SECONDS * 1000 - 200,
    label: 'Preparing your download',
    now,
  });
  return renderNotice(
    'Preparing your download',
    DOWNLOAD_ICON,
    'Preparing your download',
    body,
    inAppNote(inApp),
    ring,
  ).replace('<head>', `<head>${zipRefresh(ZIP_REFRESH_SECONDS, tries, pct ?? undefined)}`);
}

/**
 * The zip is ready. Reached by the waiting page's own refresh, so the
 * download waits for a tap: a refresh that turned straight into a download
 * left the page frozen on "Preparing", and the client sure nothing happened.
 */
export function renderZipReady(sizeBytes: number, inApp = false, shown?: number): string {
  // The waiting page's ring closes, from wherever it had got to. Quickly: the
  // wait is over, and the button under it is the point now.
  const ring = progressRing({
    pct: 100,
    from: shown,
    durationMs: 600,
    label: 'Your download is ready',
    center: `<span class="done">${DOWNLOAD_ICON}</span>`,
  });
  return renderNotice(
    'Your download is ready',
    DOWNLOAD_ICON,
    'Your download is ready',
    `One zip file, ${esc(bytesLabel(sizeBytes))}. On mobile data a big album takes a while; if it stops part way, resume it from your browser's downloads rather than starting again.`,
    `<a class="btn" href="zip">${DOWNLOAD_ICON}Download</a>${inAppNote(inApp)}`,
    ring,
  );
}

/**
 * The zip could not be built (storage stopped answering). Tries again by
 * itself a few times, a minute apart, so a hiccup costs the client a minute
 * instead of the download; after that it stops and says to come back later.
 */
export function renderZipFailed(tries = 0, inApp = false): string {
  const again = tries < 3;
  const page = renderNotice(
    'Download unavailable',
    DOWNLOAD_ICON,
    'We could not prepare this download',
    again
      ? 'Storage did not answer in time. This page tries again by itself in a minute.'
      : 'Storage did not answer in time. Wait a few minutes and open the link again.',
    inAppNote(inApp),
  );
  // Past the minute a failure is held for (ZipCacheService.request), so the
  // retry starts a new build rather than meeting the same failure.
  return again ? page.replace('<head>', `<head>${zipRefresh(65, tries + 1)}`) : page;
}

function bytesLabel(bytes: number): string {
  if (bytes <= 0) return '0 MB';
  const mb = bytes / 1024 ** 2;
  if (mb < 1) return '<1 MB';
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

/**
 * What a client opens.
 *
 * Chapters when the album has sections, the album under the days it was
 * taken — in the order the day went, first frame first — and a heart on every
 * photograph and film so the client can say which ones they want. Picks are
 * saved as they are made; "Send" tells the photographer they are done, and
 * the picks can be downloaded on their own rather than as the whole album.
 */
export function renderClientGallery(
  view: PublicAlbumView,
  token: string,
  nonce: string,
  /**
   * The page was opened inside another app's built-in browser (Messenger,
   * Facebook, Instagram…). Those cannot save files to the phone, so every
   * download button on the page fails there however correct the link is.
   */
  inAppBrowser = false,
): string {
  // A link to one section is that chapter alone, so it gets no chapter row.
  const hasSections = view.sections.length > 0 && view.part?.kind !== 'section';
  // What part of the album this is, said in the eyebrow and the tab's title.
  const partLabel =
    view.part?.kind === 'section' ? view.part.name : view.part?.kind === 'files' ? 'A selection' : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">${FAVICON_LINK}<title>${esc(partLabel ? `${view.album.name} · ${partLabel}` : view.album.name)}</title><style>
${PAGE_STYLE}
  .shell{max-width:1440px;margin:0 auto;padding:16px 16px 120px}
  .hero{padding:6px;border-radius:30px;background:var(--panel);box-shadow:0 28px 80px -48px rgba(62,39,26,.72)}
  .hero-in{padding:28px 22px;border:1px solid rgba(255,255,255,.08);border-radius:25px;background:radial-gradient(circle at 78% 20%,rgba(193,119,69,.16),transparent 34%),var(--panel);color:var(--panel-ink)}
  .eyebrow{margin:0;color:var(--panel-accent);font:10px/1.2 ui-monospace,monospace;letter-spacing:.22em;text-transform:uppercase}
  .hero h1{max-width:880px;margin:12px 0 0;font:400 clamp(36px,6.4vw,68px)/.98 ui-serif,Georgia,serif;letter-spacing:-.03em}
  .desc{max-width:62ch;margin:16px 0 0;color:var(--panel-muted)}
  .summary{display:flex;flex-wrap:wrap;align-items:center;gap:10px 18px;margin-top:24px;color:var(--panel-muted);font:12px ui-monospace,monospace}
  .actions{display:flex;flex-wrap:wrap;gap:8px}
  .grab{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 18px;border-radius:999px;border:1px solid rgba(255,255,255,.22);color:var(--panel-ink);text-decoration:none;font:600 13px ui-sans-serif,system-ui,sans-serif}
  .grab.primary{border-color:transparent;background:var(--panel-accent);color:${P.panel}}
  .grab:hover{background:rgba(255,255,255,.08)}.grab.primary:hover{filter:brightness(1.06);background:var(--panel-accent)}
  .grab svg,.icon svg{width:17px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
  /* The chapter strip scrolls sideways only, and stays pinned to the top while
     the gallery scrolls under it. Its underline used to hang 1px below the
     strip; with overflow-x set, that 1px made the strip scroll vertically too,
     so on iPhone a sideways swipe also slid it up and down. The line under the
     strip is now an inset shadow, which stays put, and the current chapter's
     underline sits inside the strip over it. It runs edge to edge (the
     negative margins undo .shell's padding) so pinned, nothing shows past it. */
  .chapters{position:sticky;top:0;z-index:20;display:flex;gap:4px;margin:22px -16px 0;padding:0 12px;overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain;scrollbar-width:none;background:var(--paper);box-shadow:inset 0 -1px var(--line)}
  .chapters::-webkit-scrollbar{display:none}
  .chapter{position:relative;flex:none;display:flex;align-items:center;gap:8px;min-height:50px;padding:0 16px;border:0;background:none;color:var(--muted);font-weight:500;white-space:nowrap;cursor:pointer}
  .chapter b{font:500 11px ui-monospace,monospace;color:var(--muted)}
  .chapter[aria-current="true"]{color:var(--ink);font-weight:650}
  .chapter[aria-current="true"]::after{content:"";position:absolute;left:12px;right:12px;bottom:0;height:2px;border-radius:2px;background:var(--accent)}
  .bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:16px}
  .seg{display:inline-flex;gap:2px;padding:3px;border-radius:12px;background:color-mix(in srgb,var(--line) 55%,transparent)}
  .seg button{display:flex;align-items:center;gap:6px;min-height:36px;padding:0 13px;border:0;border-radius:9px;background:none;color:var(--muted);cursor:pointer}
  .seg button b{font:500 11px ui-monospace,monospace}
  .seg button[aria-selected="true"]{background:var(--paper);color:var(--ink);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.12)}
  .spacer{flex:1}
  .toggle{display:inline-flex;align-items:center;gap:7px;min-height:38px;padding:0 14px;border:1px solid var(--line);border-radius:999px;background:none;color:var(--ink);cursor:pointer}
  .toggle[aria-pressed="true"]{border-color:transparent;background:var(--accent);color:var(--accent-ink)}
  .toggle svg{width:15px}
  .room{padding-top:8px}
  .day{margin-top:26px}.day h2{margin:0;font-size:17px;letter-spacing:-.02em}.day p{margin:2px 0 12px;color:var(--muted);font:12px ui-monospace,monospace}
  /* Each photo is given a column and stays in it (see the room, in the script).
     CSS columns share the whole list out again whenever it grows, so every page
     that loaded moved half the gallery, and slid photos in above the client. */
  .grid{display:flex;align-items:flex-start;gap:8px}.col{flex:1 1 0;min-width:0}
  .tile{position:relative;margin:0 0 8px;border-radius:14px;overflow:hidden;background:var(--line) center/cover}
  .tile .open{display:block;width:100%;padding:0;border:0;background:none;cursor:zoom-in}
  .open img{display:block;width:100%;height:auto;min-height:90px;object-fit:cover}
  .open img.film-icon{box-sizing:border-box;padding:8% 26%;object-fit:contain;background:var(--line)}
  .tile.film .open{cursor:pointer}
  .badge{position:absolute;left:10px;bottom:10px;display:flex;align-items:center;gap:6px;padding:4px 9px;border-radius:999px;background:rgba(20,18,16,.74);color:#fff;font:11px ui-monospace,monospace;pointer-events:none}
  .heart{position:absolute;top:8px;right:8px;display:grid;width:38px;height:38px;place-items:center;border:0;border-radius:50%;background:rgba(255,255,255,.9);color:#3b322c;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.2)}
  .heart svg{width:18px;fill:none;stroke:currentColor;stroke-width:1.9}
  .heart[aria-pressed="true"]{background:#fff;color:${P.light.accent}}.heart[aria-pressed="true"] svg{fill:currentColor}
  .tile.picked{outline:3px solid var(--accent);outline-offset:-3px}
  .tracks{margin:8px 0 0;padding:0;list-style:none}
  .track{display:grid;grid-template-columns:42px minmax(0,1fr) auto;align-items:center;gap:14px;width:100%;padding:14px 2px;border:0;border-top:1px solid var(--line);background:none;color:var(--ink);text-align:left;cursor:pointer}
  .track .play{display:grid;width:40px;height:40px;place-items:center;border-radius:50%;background:color-mix(in srgb,var(--line) 78%,transparent);color:var(--ink)}
  .track strong{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.track small{color:var(--muted)}.track time{color:var(--muted);font:12px ui-monospace,monospace}
  .note{padding:70px 20px;text-align:center;color:var(--muted)}
  .note button{margin-top:14px}
  .more{display:block;min-height:44px;margin:30px auto 0;padding:0 20px;border:1px solid var(--line);border-radius:999px;background:none;color:var(--ink);cursor:pointer}
  .overlay{position:fixed;z-index:60;inset:0;display:none;min-height:100dvh;background:#141210;color:#fff}.overlay.open{display:flex;flex-direction:column}
  .vbar{display:flex;align-items:center;gap:8px;padding:12px}.vtitle{min-width:0;flex:1}.vtitle strong{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px}.vtitle small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:rgba(255,255,255,.74);font:11px ui-monospace,monospace}
  .round{display:grid;width:44px;height:44px;padding:0;place-items:center;border:0;border-radius:50%;background:rgba(255,255,255,.1);color:#fff;cursor:pointer;text-decoration:none}
  .round svg{width:18px;fill:none;stroke:currentColor;stroke-width:1.8}
  .round[aria-pressed="true"]{background:#fff;color:${P.light.accent}}.round[aria-pressed="true"] svg{fill:currentColor}
  .stage{position:relative;display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);min-height:0;flex:1;place-items:center;overflow:hidden}
  .stage img{max-width:100%;max-height:100%;object-fit:contain;transform:translate3d(var(--x,0),var(--y,0),0) scale(var(--scale,1));transition:transform .36s cubic-bezier(.16,1,.3,1)}
  .stage.drag img{transition:none}
  /* The photo on screen, and the one beside it that a swipe pulls in. The stage
     takes every touch itself: left to the browser, a finger was taken away
     after its first move, and a pinch enlarged the page instead of the photo. */
  .photos{touch-action:none}
  .slide{position:absolute;inset:0;display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);place-items:center;background:center/contain no-repeat;transform:translate3d(var(--slide,0px),0,0)}
  .photos.glide .slide{transition:transform .24s cubic-bezier(.16,1,.3,1)}
  .film-note{position:absolute;max-width:34rem;margin:0;padding:0 28px;color:rgba(255,255,255,.86);text-align:center;pointer-events:none}
  .nav{position:absolute;top:50%;transform:translateY(-50%)}.prev{left:14px}.next{right:14px}
  .video{width:100%;height:100%;max-width:100%;max-height:100%;object-fit:contain;background:#141210}
  .dock{position:fixed;z-index:45;right:12px;bottom:12px;left:12px;display:none;max-width:920px;margin:auto;padding:6px;border-radius:24px;background:rgba(27,24,22,.97);color:#fff;box-shadow:0 24px 70px -28px rgba(58,38,27,.8)}
  .dock.open{display:block}.has-picks .dock{bottom:88px}
  .dock-in{display:grid;grid-template-columns:44px minmax(0,1fr) 44px;align-items:center;gap:10px;padding:10px 12px;border:1px solid rgba(255,255,255,.08);border-radius:19px}
  .dock-meta{min-width:0}.dock-meta strong{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dock-meta small{color:rgba(255,255,255,.74)}
  .range{width:100%;accent-color:${P.panelAccent}}
  .picks{position:fixed;z-index:50;left:50%;bottom:16px;display:none;align-items:center;gap:12px;max-width:calc(100vw - 24px);padding:9px 10px 9px 18px;border-radius:999px;background:var(--panel);color:#fff;box-shadow:0 22px 60px -24px rgba(40,24,16,.7);transform:translateX(-50%)}
  .picks.show{display:flex}
  .picks .count{display:flex;align-items:center;gap:8px;font-weight:600;white-space:nowrap}
  .picks .count b{display:grid;min-width:26px;height:26px;padding:0 7px;place-items:center;border-radius:999px;background:var(--panel-accent);color:${P.panel};font:600 12px ui-monospace,monospace}
  .picks a,.picks button{display:inline-flex;align-items:center;min-height:38px;padding:0 15px;border:0;border-radius:999px;background:rgba(255,255,255,.12);color:#fff;font:500 13px ui-sans-serif,system-ui,sans-serif;text-decoration:none;white-space:nowrap;cursor:pointer}
  .picks svg{fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
  .picks .send{background:var(--panel-accent);color:${P.panel};font-weight:650}
  .picks .sent{color:var(--panel-muted);font-size:12px;white-space:nowrap}
  @media(min-width:640px){.shell{padding:26px 26px 120px}.chapters{margin-inline:-26px;padding-inline:22px}.hero-in{padding:40px}.grid{gap:10px}.tile{margin-bottom:10px}}
  @media(min-width:1000px){.hero-in{padding:52px}}
  /* Room under the last row for the player with the picks bar below it. */
  .has-picks.has-dock .shell{padding-bottom:220px}
  @media(max-width:520px){.picks{gap:8px;padding-left:12px}.picks .dl-label{display:none}.picks .sent{display:none}}
  @media(max-width:360px){.seg{max-width:100%;overflow-x:auto;scrollbar-width:none}.seg button{flex:none;gap:4px;padding:0 8px}.vbar{gap:4px;padding:10px 8px}.picks{gap:5px;padding:9px 8px}.picks .count{gap:5px}.picks a,.picks button{padding:0 9px}}
  .inapp{background:#fff4e5;color:#5c3b00;border-bottom:1px solid #f0c987;padding:10px 16px;font:14px/1.4 system-ui,sans-serif;text-align:center}
  .toast{position:fixed;z-index:70;left:50%;bottom:24px;max-width:calc(100vw - 32px);padding:11px 18px;border:1px solid rgba(255,255,255,.18);border-radius:999px;background:rgba(20,18,16,.94);color:#fff;font:500 13px/1.35 ui-sans-serif,system-ui,sans-serif;text-align:center;opacity:0;transform:translate(-50%,8px);transition:opacity .2s,transform .2s;pointer-events:none}
  .toast.show{opacity:1;transform:translate(-50%,0)}
  .saver{position:fixed;z-index:80;inset:0;display:none;align-items:flex-end;justify-content:center;padding:12px;background:rgba(12,10,8,.5)}
  .saver.open{display:flex}
  .saver-card{width:min(440px,100%);padding:22px 20px 18px;border-radius:24px;background:var(--panel);color:var(--panel-ink);box-shadow:0 22px 60px -24px rgba(40,24,16,.7);font:400 14px/1.45 ui-sans-serif,system-ui,sans-serif}
  .saver-card strong{display:block;font-size:17px;font-weight:650}
  .saver-card p{margin:6px 0 14px;overflow-wrap:anywhere}
  .saver-card small{display:block;min-height:1em;margin-top:10px;color:var(--panel-muted);font-size:12.5px}
  .saver-bar{height:6px;overflow:hidden;border-radius:999px;background:rgba(255,255,255,.14)}
  .saver-bar i{display:block;width:0;height:100%;border-radius:inherit;background:var(--panel-accent);transition:width .3s}
  .saver-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:16px}
  .saver-actions .grab{cursor:pointer;background:none}
  .saver-actions .grab.primary{background:var(--panel-accent)}
${view.downloads ? '  .open img,.stage img{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;-webkit-user-drag:none}\n' : ''}</style></head><body>
${inAppBrowser && view.downloads ? `<div class="inapp" role="note">${IN_APP_NOTE}</div>` : ''}
<div class="shell">
  <header class="hero"><div class="hero-in">
    <p class="eyebrow">${view.downloads ? 'Private delivery' : 'Portfolio'}${partLabel ? ` · ${esc(partLabel)}` : ''}</p>
    <h1>${esc(view.album.name)}</h1>
    ${view.album.description ? `<p class="desc">${esc(view.album.description)}</p>` : ''}
    <div class="summary">
      <span>${view.total} item${view.total === 1 ? '' : 's'}${view.downloads ? ` · ${bytesLabel(view.totalBytes)}` : ''}</span>
      <span class="actions">${view.downloads && view.total > 0 ? `<a id="grabAll" class="grab" href="/s/${esc(token)}/zip">${DOWNLOAD_ICON}Download all</a>` : ''}</span>
    </div>
  </div></header>
  ${hasSections ? '<nav id="chapters" class="chapters" aria-label="Chapters"></nav>' : ''}
  <div class="bar"><div id="kinds" class="seg" role="tablist" aria-label="Show"></div><span class="spacer"></span><button id="mine" class="toggle" type="button" aria-pressed="false" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 20s-7-4.6-7-9.4A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.6C19 15.4 12 20 12 20z"/></svg><span id="mineLabel">My picks</span></button></div>
  <main id="room" class="room" aria-busy="false"></main>
  <div id="sentinel" aria-hidden="true"></div>
  <button id="more" class="more" type="button" hidden>Load more</button>
</div>
<p id="live" class="sr" aria-live="polite"></p>
<div id="toast" class="toast" aria-hidden="true"></div>
<div id="saver" class="saver" role="dialog" aria-modal="true" aria-labelledby="saverTitle"><div class="saver-card"><strong id="saverTitle">Saving to your phone</strong><p id="saverText"></p><div class="saver-bar" aria-hidden="true"><i id="saverFill"></i></div><small id="saverHint"></small><div class="saver-actions"><button id="saverStop" class="grab" type="button">Stop</button><button id="saverGo" class="grab primary" type="button" hidden>Save to Photos</button></div></div></div>
<div id="picks" class="picks" role="region" aria-label="Your picks"><span class="count"><b id="pickCount">0</b><span>picked</span></span><a id="pickZip" aria-label="Download your picks" href="/s/${esc(token)}/picks/zip">${DOWNLOAD_ICON.replace('<svg', '<svg width="16"')}<span class="dl-label">&nbsp;Download</span></a><button id="send" class="send" type="button">Send to photographer</button><span id="sent" class="sent"></span></div>
<div id="viewer" class="overlay" role="dialog" aria-modal="true" aria-label="Photo viewer"><div class="vbar"><button id="viewerClose" class="round" aria-label="Close">&#10005;</button><div class="vtitle"><strong id="viewerName"></strong><small id="viewerCount"></small></div><button id="zoomOut" class="round" aria-label="Zoom out">&#8722;</button><button id="zoomIn" class="round" aria-label="Zoom in">+</button><button id="viewerPick" class="round" aria-pressed="false" aria-label="Pick this photo" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.6-7-9.4A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.6C19 15.4 12 20 12 20z"/></svg></button><a id="viewerDownload" class="round" aria-label="Download">${DOWNLOAD_ICON}</a></div><div id="photoStage" class="stage photos"><div id="slideA" class="slide"><img id="viewerImage" alt=""></div><div id="slideB" class="slide" hidden></div><button id="photoPrev" class="round nav prev" aria-label="Previous">&#8592;</button><button id="photoNext" class="round nav next" aria-label="Next">&#8594;</button></div></div>
<div id="videoViewer" class="overlay" role="dialog" aria-modal="true" aria-label="Video player"><div class="vbar"><button id="videoClose" class="round" aria-label="Close">&#10005;</button><div class="vtitle"><strong id="videoName"></strong><small id="videoMeta"></small></div><a id="videoDownload" class="round" aria-label="Download">${DOWNLOAD_ICON}</a></div><div class="stage"><video id="video" class="video" controls playsinline></video><p id="videoNote" class="film-note" role="alert" hidden></p></div></div>
<div id="dock" class="dock"><div class="dock-in"><button id="audioToggle" class="round" aria-label="Play">&#9654;</button><div class="dock-meta"><strong id="audioName"></strong><small id="audioClock">0:00 / 0:00</small><input id="audioRange" class="range" type="range" min="0" max="0" step=".1" value="0" aria-label="Audio position"></div><button id="audioNext" class="round" aria-label="Next track">&#9197;</button></div><audio id="audio"></audio></div>
<script nonce="${esc(nonce)}">
(() => {
  'use strict';
  const initial = ${safeJson(view)};
  const token = ${safeJson(token)};
  const filmIcon = ${safeJson(FILM_ICON_URL)};
  const base = '/s/' + encodeURIComponent(token);
  const HEART = 'M12 20s-7-4.6-7-9.4A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.6C19 15.4 12 20 12 20z';
  const el = (id) => document.getElementById(id);
  const room = el('room');
  const state = { section: null, kind: 'all', picked: false, files: initial.files, cursor: initial.nextCursor, counts: initial.counts, loading: false, failed: false, seq: 0 };
  const picks = { enabled: !!initial.picks.enabled, count: initial.picks.count || 0, sentAt: initial.picks.sentAt, keys: new Set() };
  initial.files.forEach((file) => { if (file.picked) picks.keys.add(file.id); });
  let photoList = [], photoIndex = 0, scale = 1, offsetX = 0, offsetY = 0, filmFile = null, audioList = [], queue = [], playing = null;
  const inApp = ${inAppBrowser ? 'true' : 'false'};
  /** Which file each tile's picture is, for saving the original when it is held. */
  const fileOf = new WeakMap();

  // A permanent address that signs at click time, so a tab left open overnight
  // still downloads. downloadUrl only decides whether the button shows at all.
  const fileDownload = (file) => (file.downloadUrl ? '/s/' + encodeURIComponent(token) + '/files/' + encodeURIComponent(file.id) + '/download' : (file.url || ''));
  const kindOf = (file) => (file.contentType || '').split('/')[0];
  const pad = (n) => String(n).padStart(2, '0');
  const clock = (seconds) => { seconds = Number.isFinite(seconds) ? Math.floor(seconds) : 0; const h = Math.floor(seconds / 3600), m = Math.floor(seconds / 60) % 60, s = pad(seconds % 60); return h ? h + ':' + pad(m) + ':' + s : m + ':' + s; };
  const duration = (ms) => (ms ? clock(ms / 1000) : '');
  const say = (text) => { el('live').textContent = ''; setTimeout(() => { el('live').textContent = text; }, 30); };

  // The same days the app shows — mirrors lib/media-days.ts. A capture time is
  // the camera's wall clock and is read as written, never through a Date.
  const WALL = /^(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2}):(\\d{2})/;
  function dayKey(file) {
    const m = file.takenAt ? WALL.exec(file.takenAt) : null;
    if (m) return m[1] + '-' + m[2] + '-' + m[3];
    const d = new Date(file.createdAt);
    if (Number.isNaN(d.getTime())) return 'undated';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function dayTitle(key) {
    const m = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(key);
    if (!m) return 'Undated';
    const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const now = new Date();
    const opts = { weekday: 'long', day: 'numeric', month: 'long' };
    if (date.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
    return date.toLocaleDateString('en-GB', opts);
  }
  function span(files) {
    const times = files.map((f) => { const m = f.takenAt ? WALL.exec(f.takenAt) : null; return m ? m[4] + ':' + m[5] : null; }).filter(Boolean).sort();
    return times.length > 1 && times[0] !== times[times.length - 1] ? times[0] + ' – ' + times[times.length - 1] : null;
  }

  const isOpen = (id) => el(id).classList.contains('open');
  const clamp = (value, least, most) => Math.min(most, Math.max(least, value));
  let toastTimer = 0;
  const tell = (text) => { const toast = el('toast'); toast.textContent = text; toast.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 3200); say(text); };

  function node(tag, className, text) { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; }
  function svgHeart() { const ns = 'http://www.w3.org/2000/svg'; const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); const path = document.createElementNS(ns, 'path'); path.setAttribute('d', HEART); svg.append(path); return svg; }

  // ── Chapters, kinds and "my picks" ──────────────────────────────────────
  function renderChapters() {
    const nav = el('chapters');
    if (!nav) return;
    const focused = nav.contains(document.activeElement);
    nav.replaceChildren();
    const all = [{ id: null, name: 'Everything', count: initial.total }].concat(initial.sections);
    all.forEach((chapter) => {
      const b = node('button', 'chapter'); b.type = 'button';
      b.append(node('span', '', chapter.name), node('b', '', String(chapter.count)));
      if (state.section === chapter.id) b.setAttribute('aria-current', 'true');
      b.addEventListener('click', () => { if (state.section === chapter.id) return; state.section = chapter.id; renderChapters(); const top = chapterTop(); const pinned = top !== null && window.scrollY > top; load(true).then(() => { if (pinned) window.scrollTo({ top, behavior: 'instant' }); }); });
      nav.append(b);
    });
    // Bring the current chapter fully into the strip, moving only sideways.
    const current = nav.querySelector('[aria-current="true"]');
    if (current) {
      if (focused) current.focus({ preventScroll: true });
      const left = current.offsetLeft, right = left + current.offsetWidth;
      if (left < nav.scrollLeft) nav.scrollLeft = Math.max(0, left - 12);
      else if (right > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = right - nav.clientWidth + 12;
    }
  }
  // The strip stays pinned while the gallery scrolls, so a chapter picked from
  // far down would open mid-way. Once it has loaded, the page goes back to
  // where the strip sits (after the load: while it runs the gallery is empty
  // and the page too short to scroll there). This is where that is.
  function chapterTop() {
    const hero = document.querySelector('.hero');
    return hero ? Math.round(hero.getBoundingClientRect().bottom + window.scrollY + 22) : null;
  }
  function renderKinds() {
    const bar = el('kinds'), focused = bar.contains(document.activeElement); bar.replaceChildren();
    const kinds = initial.kinds.filter((k) => (initial.counts[k] || 0) > 0);
    const options = (kinds.length > 1 ? ['all'] : []).concat(kinds);
    bar.hidden = options.length < 2;
    const labels = { all: 'All', image: 'Photos', video: 'Films', audio: 'Audio' };
    options.forEach((kind) => {
      const b = node('button'); b.type = 'button'; b.setAttribute('role', 'tab');
      const n = kind === 'all' ? (state.counts.image || 0) + (state.counts.video || 0) + (state.counts.audio || 0) : state.counts[kind] || 0;
      b.append(node('span', '', labels[kind]), node('b', '', String(n)));
      b.setAttribute('aria-selected', String(state.kind === kind));
      b.addEventListener('click', () => { if (state.kind === kind) return; state.kind = kind; load(true); });
      bar.append(b);
    });
    const current = focused && bar.querySelector('[aria-selected="true"]');
    if (current) current.focus({ preventScroll: true });
    if (options.length === 1) state.kind = options[0];
  }
  const mine = el('mine');
  if (picks.enabled) {
    mine.hidden = false;
    mine.addEventListener('click', () => { state.picked = !state.picked; mine.setAttribute('aria-pressed', String(state.picked)); load(true); });
  }

  // ── Loading ────────────────────────────────────────────────────────────
  function query(cursor) {
    const p = new URLSearchParams();
    if (state.section) p.set('section', state.section);
    if (state.kind !== 'all') p.set('kind', state.kind);
    if (state.picked) p.set('picked', 'true');
    p.set('limit', '60');
    if (cursor) p.set('cursor', cursor);
    return base + '/data?' + p.toString();
  }
  // Every change of chapter, kind or picks asks the server for exactly that,
  // so the Films tab of a long album shows its films instead of "none yet"
  // while they sit on later pages of photographs.
  async function load(reset) {
    const seq = ++state.seq;
    if (reset) { state.files = []; state.cursor = null; }
    state.loading = true; state.failed = false; render();
    try {
      const response = await fetch(query(reset ? null : state.cursor), { credentials: 'omit' });
      if (!response.ok) throw new Error('load');
      const page = await response.json();
      if (seq !== state.seq) return;
      state.files = reset ? page.files : state.files.concat(page.files);
      state.cursor = page.nextCursor;
      state.counts = page.counts;
      page.files.forEach((file) => { if (file.picked) picks.keys.add(file.id); });
      picks.count = page.picks.count;
      // An open photo steps on into what has just arrived.
      if (!reset && isOpen('viewer')) photoList = photoList.concat(page.files.filter((file) => kindOf(file) === 'image'));
    } catch (error) {
      if (seq === state.seq) state.failed = true;
    } finally {
      if (seq === state.seq) {
        state.loading = false; renderKinds(); render(); renderPicks();
        if (reset) { const note = room.querySelector('.note'); say(note ? note.textContent : 'Showing ' + shownCount() + ' items.'); }
        photosArrived(); lookAgain();
      }
    }
  }
  const shownCount = () => (state.counts.image || 0) + (state.counts.video || 0) + (state.counts.audio || 0);
  const nearEnd = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting && state.cursor && !state.loading && !state.failed) load(false);
  }, { rootMargin: '900px 0px' });
  // The end only reports crossing into view. On a tall screen one page may not
  // push it out again, so it is asked afresh after every load.
  const lookAgain = () => { nearEnd.unobserve(el('sentinel')); nearEnd.observe(el('sentinel')); };
  lookAgain();
  el('more').addEventListener('click', () => load(false));

  // ── The room ───────────────────────────────────────────────────────────
  function paintHeart(b, file) {
    const on = picks.keys.has(file.id);
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', (on ? 'Remove from picks: ' : 'Pick: ') + file.originalName);
  }
  function heartButton(file) {
    const b = node('button', 'heart'); b.type = 'button';
    paintHeart(b, file);
    b.append(svgHeart());
    b.addEventListener('click', (event) => { event.stopPropagation(); togglePick(file); });
    return b;
  }
  const isFilm = (file) => kindOf(file) === 'video';
  // A film shows its poster if it was posted somewhere, and otherwise the
  // Virgo video icon: uploads no longer get a frame of their own.
  const hasIcon = (file) => isFilm(file) && !file.posterUrl;
  /**
   * A tile's width over its height, or 0 when the file's size is not known. An
   * icon tile keeps the film's shape within 9:16 and 16:9, so a panorama does
   * not shrink the icon to a speck.
   */
  function ratio(file) {
    if (!file.width || !file.height) return isFilm(file) ? 16 / 9 : 0;
    const own = file.width / file.height;
    return hasIcon(file) ? clamp(own, 9 / 16, 16 / 9) : own;
  }
  function tile(file) {
    const film = isFilm(file), icon = hasIcon(file);
    const t = node('div', 'tile' + (film ? ' film' : '') + (picks.keys.has(file.id) ? ' picked' : ''));
    if (file.blurDataUrl) t.style.backgroundImage = 'url("' + file.blurDataUrl + '")';
    const open = node('button', 'open'); open.type = 'button';
    open.setAttribute('aria-label', (film ? 'Play ' : 'View ') + file.originalName);
    const img = document.createElement('img');
    img.src = icon ? filmIcon : (film ? file.posterUrl : file.thumbUrl || file.url) || '';
    if (icon) img.className = 'film-icon';
    img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
    fileOf.set(img, file);
    const shape = ratio(file);
    if (shape) img.style.aspectRatio = String(shape);
    open.append(img);
    open.addEventListener('click', () => (film ? openVideo(file) : openPhoto(file)));
    t.append(open);
    if (film) { const badge = node('span', 'badge', '▶ ' + (file.processingStatus === 'pending' ? 'Preparing' : duration(file.durationMs))); t.append(badge); }
    if (picks.enabled) t.append(heartButton(file));
    return t;
  }

  // What is on screen: the days in order, and the column each file was given.
  // A change adds to this or takes from it, and leaves the rest where it is: a
  // client scrolling down must never have the photos change places, and a tap
  // on a heart must not build the gallery again.
  const days = [], tiles = new Map();
  const wider = [640, 1000, 1300].map((px) => window.matchMedia('(min-width:' + px + 'px)'));
  const columnCount = () => 2 + wider.filter((size) => size.matches).length;
  // Heights are counted in column widths, so they hold at any screen size.
  const heightOf = (file) => 1 / (ratio(file) || 1) + 0.045;
  function putTile(day, file) {
    // The shortest column, the leftmost when they are level: across, then on
    // down, so the order reads the way the day went.
    const col = day.cols.reduce((best, c) => (c.height < best.height - 0.001 ? c : best));
    const place = tiles.get(file.id) || { node: tile(file), day: day, file: file };
    place.col = col; col.height += heightOf(file);
    col.node.append(place.node);
    tiles.set(file.id, place);
  }
  function setColumns(day) {
    day.cols = Array.from({ length: columnCount() }, () => ({ node: node('div', 'col'), height: 0 }));
    day.files.forEach((file) => putTile(day, file));
    day.grid.replaceChildren(...day.cols.map((col) => col.node));
  }
  // Another number of columns fits: a phone turned round, a window resized.
  wider.forEach((size) => { if (size.addEventListener) size.addEventListener('change', () => days.forEach(setColumns)); });
  function addDay(key) {
    const section = node('section', 'day'), note = node('p'), grid = node('div', 'grid');
    section.append(node('h2', '', dayTitle(key)), note, grid);
    room.insertBefore(section, soundBox);
    const day = { key: key, files: [], cols: [], section: section, note: note, grid: grid };
    setColumns(day); days.push(day);
    return day;
  }
  function dayNote(day) {
    const s = span(day.files);
    day.note.textContent = day.files.length + ' item' + (day.files.length === 1 ? '' : 's') + (s ? ' · ' + s : '');
  }
  function dropTile(id) {
    const { node: gone, day, col, file } = tiles.get(id);
    if (gone.contains(document.activeElement)) mine.focus({ preventScroll: true });
    gone.remove(); tiles.delete(id);
    col.height -= heightOf(file); day.files = day.files.filter((f) => f.id !== id);
    if (day.files.length) dayNote(day); else { day.section.remove(); days.splice(days.indexOf(day), 1); }
  }
  let soundBox = null, soundIds = '';
  function paintSound() {
    if (!soundBox) return;
    soundBox.querySelectorAll('.track').forEach((b, index) => {
      const file = audioList[index], on = file.id === playing && !el('audio').paused;
      b.firstChild.textContent = on ? 'Ⅱ' : '▶';
      b.setAttribute('aria-label', (on ? 'Pause ' : 'Play ') + (file.mediaTitle || file.originalName));
    });
  }
  function drawSound(sound) {
    const ids = sound.map((file) => file.id).join();
    if (soundBox && ids !== soundIds) { soundBox.remove(); soundBox = null; }
    soundIds = ids;
    if (!sound.length) return;
    audioList = sound;
    // More of the list that is playing has loaded: Next carries on into it.
    if (sound.some((file) => file.id === playing)) queue = sound;
    if (!soundBox) {
      soundBox = node('section', 'day');
      const list = node('ol', 'tracks');
      soundBox.append(node('h2', '', 'Recordings'), node('p', '', sound.length + ' file' + (sound.length === 1 ? '' : 's')), list);
      sound.forEach((file, index) => {
        const li = document.createElement('li'), text = document.createElement('span');
        const b = node('button', 'track'); b.type = 'button';
        text.append(node('strong', '', file.mediaTitle || file.originalName), node('small', '', file.mediaArtist || dayTitle(dayKey(file))));
        b.append(node('span', 'play'), text, node('time', '', duration(file.durationMs)));
        b.addEventListener('click', () => playAudio(sound, index));
        li.append(b); list.append(li);
      });
      room.append(soundBox);
    }
    paintSound();
  }
  function render() {
    room.setAttribute('aria-busy', String(state.loading));
    el('more').hidden = !state.cursor || state.loading;
    if (!state.files.length) {
      const note = node('div', 'note');
      if (state.loading) note.textContent = 'Loading…';
      else if (state.failed) { note.textContent = 'This could not be loaded. Your connection may have dropped.'; const retry = node('button', 'more', 'Try again'); retry.type = 'button'; retry.addEventListener('click', () => load(true)); note.append(retry); }
      else if (state.picked) note.textContent = 'Nothing picked yet. Tap the heart on any photo or film you want.';
      else if (state.section) note.textContent = 'Nothing in this chapter' + (state.kind === 'all' ? '.' : ' of that kind.');
      else note.textContent = 'Nothing has been shared here yet.';
      days.length = 0; tiles.clear(); soundBox = null;
      room.replaceChildren(note);
      return;
    }
    const note = room.querySelector('.note');
    if (note) note.remove();
    drawSound(state.files.filter((f) => kindOf(f) === 'audio'));
    const visual = state.files.filter((f) => ['image', 'video'].includes(kindOf(f)));
    const here = new Set(visual.map((file) => file.id));
    Array.from(tiles.keys()).forEach((id) => { if (!here.has(id)) dropTile(id); });
    // Consecutive days, in the order the server sent them: the story order.
    const grown = new Set();
    visual.forEach((file) => {
      if (tiles.has(file.id)) return;
      const key = dayKey(file); let day = days[days.length - 1];
      if (!day || day.key !== key) day = addDay(key);
      day.files.push(file); putTile(day, file); grown.add(day);
    });
    grown.forEach(dayNote);
  }

  // ── Picks ──────────────────────────────────────────────────────────────
  function paintPick(file) {
    const place = tiles.get(file.id); if (!place) return;
    place.node.classList.toggle('picked', picks.keys.has(file.id));
    const heart = place.node.querySelector('.heart'); if (heart) paintHeart(heart, file);
  }
  async function togglePick(file) {
    const was = picks.keys.has(file.id);
    const next = !was;
    // Shown at once, taken back if the server says no: a tap that waits a
    // round trip for its heart to fill feels broken on mobile data.
    if (next) picks.keys.add(file.id); else picks.keys.delete(file.id);
    picks.count += next ? 1 : -1;
    paintPick(file); renderPicks(); syncViewerPick();
    try {
      const response = await fetch(base + '/picks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit', body: JSON.stringify({ id: file.id, picked: next }) });
      if (!response.ok) throw new Error('pick');
      const result = await response.json();
      picks.count = result.count;
      say(next ? 'Picked. ' + result.count + ' picked in all.' : 'Removed. ' + result.count + ' picked in all.');
      if (state.picked && !next && state.files.some((f) => f.id === file.id)) {
        state.files = state.files.filter((f) => f.id !== file.id);
        const kind = kindOf(file); state.counts[kind] = Math.max(0, (state.counts[kind] || 0) - 1);
        renderKinds(); render();
      }
    } catch (error) {
      if (was) picks.keys.add(file.id); else picks.keys.delete(file.id);
      picks.count += next ? -1 : 1;
      tell('That did not save. Check your connection and try again.');
    }
    paintPick(file); renderPicks(); syncViewerPick();
  }
  function renderPicks() {
    const bar = el('picks');
    const show = picks.enabled && picks.count > 0;
    bar.classList.toggle('show', show);
    document.body.classList.toggle('has-picks', show);
    el('pickCount').textContent = String(picks.count);
    el('mineLabel').textContent = picks.count > 0 ? 'My picks · ' + picks.count : 'My picks';
    el('sent').textContent = picks.sentAt ? 'Sent ' + new Date(picks.sentAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
    el('send').textContent = picks.sentAt ? 'Send again' : 'Send to photographer';
  }
  el('send').addEventListener('click', async () => {
    const button = el('send'); button.disabled = true;
    try {
      const response = await fetch(base + '/picks/send', { method: 'POST', credentials: 'omit' });
      if (!response.ok) throw new Error('send');
      const result = await response.json();
      picks.sentAt = result.sentAt;
      say('Sent. Your photographer has your ' + result.count + ' picks.');
    } catch (error) {
      say('That did not send. Your picks are saved — try again in a moment.');
    } finally { button.disabled = false; renderPicks(); }
  });

  // ── What is open on top ────────────────────────────────────────────────
  // An open photo or film is one step of the phone's own Back, which used to
  // leave the gallery altogether. While something is open, the page behind it
  // is out of reach for the keyboard and a screen reader too.
  let opener = null, stepped = false, leaving = false;
  function layers() {
    const saving = isOpen('saver'), viewing = isOpen('viewer') || isOpen('videoViewer');
    [document.querySelector('.shell'), el('picks'), el('dock')].forEach((n) => { n.inert = viewing || saving; });
    el('viewer').inert = el('videoViewer').inert = saving;
    document.body.style.overflow = viewing || saving ? 'hidden' : '';
  }
  function addStep() { if (stepped || leaving) return; stepped = true; history.pushState({ virgoOpen: true }, ''); }
  function openOverlay(id, first) {
    opener = document.activeElement;
    el(id).classList.add('open'); layers();
    el(first).focus({ preventScroll: true });
    addStep();
  }
  function hideOverlay() {
    const id = isOpen('viewer') ? 'viewer' : isOpen('videoViewer') ? 'videoViewer' : null;
    if (!id) return;
    if (id === 'viewer') letGo(); else el('video').pause();
    el(id).classList.remove('open'); layers();
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  }
  function closeOverlay() { hideOverlay(); if (stepped) { stepped = false; leaving = true; history.back(); } }
  window.addEventListener('popstate', () => {
    // The answer to our own step back, which comes a moment later: whatever
    // was opened meanwhile stays open, and gets its step now.
    if (leaving) { leaving = false; if (isOpen('viewer') || isOpen('videoViewer')) addStep(); return; }
    stepped = false; hideOverlay();
  });

  // ── Viewer ─────────────────────────────────────────────────────────────
  // Two slides take turns: the photo on screen, and the one beside it, which
  // is the next one made ready early or whichever one a finger is pulling in.
  const stage = el('photoStage');
  let slide = el('slideA'), spare = el('slideB'), heading = 1, wanted = false, shownAt = 0, slowTimer = 0;
  const slideTo = (target, x) => target.style.setProperty('--slide', x + 'px');
  // Where a step leads. Round to the other end once everything has loaded;
  // until then the last photo here is not the last one there is.
  function neighbour(by) {
    const count = photoList.length, index = photoIndex + by;
    if (index >= 0 && index < count) return index;
    return state.cursor || count < 2 ? -1 : (index + count) % count;
  }
  function fillSlide(target, file) {
    if (target.file === file && !target.failed) return;
    // A new picture each time: a reused one keeps the last photo on screen,
    // under the new photo's name, for as long as a slow line takes. The
    // gallery's own thumbnail stands in until the photo is here.
    const img = document.createElement('img');
    target.file = file; target.ready = false; target.failed = false;
    const light = file.thumbUrl || file.blurDataUrl;
    target.style.backgroundImage = light ? 'url("' + light + '")' : '';
    const settled = (ok) => {
      if (target.firstElementChild !== img) return;
      target.ready = ok; target.failed = !ok;
      if (ok) target.style.backgroundImage = '';
      if (target !== slide || !isOpen('viewer')) return;
      showCount(); if (ok) readyNext();
    };
    img.addEventListener('load', () => (img.decode ? img.decode().catch(() => {}) : Promise.resolve()).then(() => settled(true)));
    img.addEventListener('error', () => settled(false));
    img.alt = file.originalName; img.draggable = false;
    const sources = file.displaySources || [];
    if (sources.length) { img.sizes = '100vw'; img.srcset = sources.map((s) => s.url + ' ' + s.width + 'w').join(', '); img.src = sources[sources.length - 1].url; }
    else img.src = file.url || '';
    target.replaceChildren(img);
  }
  function readyNext() {
    const index = neighbour(heading);
    if (index < 0 || touch || settle || (navigator.connection && navigator.connection.saveData)) return;
    fillSlide(spare, photoList[index]);
  }
  function showCount() {
    const total = state.cursor ? Math.max(state.counts.image || 0, photoList.length) : photoList.length;
    const slow = wanted || (!slide.ready && performance.now() - shownAt > 380);
    el('viewerCount').textContent = slide.failed && !wanted ? 'Could not load' : slow ? 'Loading…' : (photoIndex + 1) + ' / ' + total;
  }
  function applyPhoto() {
    const image = slide.firstElementChild;
    // Only as far as the photo's own edges, so it cannot be dragged away.
    const x = Math.max(0, (image.offsetWidth * scale - stage.clientWidth) / 2), y = Math.max(0, (image.offsetHeight * scale - stage.clientHeight) / 2);
    offsetX = clamp(offsetX, -x, x); offsetY = clamp(offsetY, -y, y);
    image.style.setProperty('--scale', String(scale)); image.style.setProperty('--x', offsetX + 'px'); image.style.setProperty('--y', offsetY + 'px');
  }
  function resetPhoto() { scale = 1; offsetX = 0; offsetY = 0; applyPhoto(); }
  // The point under the finger or the cursor stays where it is.
  function zoomTo(next, x, y) {
    const box = stage.getBoundingClientRect(), by = next / scale;
    const px = x - box.left - box.width / 2, py = y - box.top - box.height / 2;
    offsetX = px - (px - offsetX) * by; offsetY = py - (py - offsetY) * by;
    scale = next; applyPhoto();
  }
  function syncViewerPick() { const b = el('viewerPick'); const file = photoList[photoIndex]; if (!picks.enabled || !file) { b.hidden = true; return; } b.hidden = false; const on = picks.keys.has(file.id); b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? 'Remove from picks' : 'Pick this photo'); }
  function showPhoto() {
    const file = photoList[photoIndex]; if (!file) return;
    fillSlide(slide, file);
    slide.hidden = false; spare.hidden = true; slideTo(slide, 0);
    const before = el('viewerImage'); if (before) before.removeAttribute('id');
    slide.firstElementChild.id = 'viewerImage';
    resetPhoto();
    el('viewerName').textContent = file.originalName;
    shownAt = performance.now(); clearTimeout(slowTimer); slowTimer = setTimeout(showCount, 400); showCount();
    // No download on a link that offers none, rather than one that opens the rendition.
    el('viewerDownload').hidden = !file.downloadUrl;
    el('viewerDownload').href = fileDownload(file);
    syncViewerPick();
    if (slide.ready) readyNext();
    // The gallery loads as it is scrolled; the viewer asks as it nears the end
    // of what is here, so a client can go through the whole album in it.
    if (photoIndex >= photoList.length - 8 && state.cursor && !state.loading && !state.failed) load(false);
  }
  function openPhoto(file) {
    photoList = state.files.filter((f) => kindOf(f) === 'image'); photoIndex = Math.max(0, photoList.indexOf(file));
    heading = 1; wanted = false;
    openOverlay('viewer', 'viewerClose'); showPhoto();
  }
  function turnTo(index, by) {
    fillSlide(spare, photoList[index]);
    const gone = slide; slide = spare; spare = gone;
    photoIndex = index; heading = by; wanted = false;
    showPhoto();
  }
  function stepPhoto(by) {
    if (scale > 1 || !photoList.length) return;
    if (settle) settle();
    const index = neighbour(by);
    if (index >= 0) { turnTo(index, by); return; }
    // Past the last photo that has loaded: fetch more, then carry on by itself.
    if (by > 0 && state.cursor) { wanted = true; showCount(); if (!state.loading) load(false); }
  }
  function photosArrived() {
    if (!isOpen('viewer')) return;
    if (!wanted) { showCount(); return; }
    wanted = false;
    // A photo enlarged while the next was on its way is being looked at: it stays.
    if (!state.failed && scale <= 1) { stepPhoto(1); return; }
    showCount(); if (state.failed) tell('More photos could not be loaded. Check your connection and try again.');
  }

  // ── Fingers on a photo ─────────────────────────────────────────────────
  // One finger on a whole photo swipes to the next; on an enlarged one it moves
  // the photo about. Two pinch. Two taps enlarge, and two more put it back. A
  // mouse only moves an enlarged photo: it has the arrows.
  const fingers = new Map();
  let touch = null, settle = null, lastTap = null, arrowAt = 0, byTouch = false;
  const apart = () => stage.clientWidth + 16;
  const middle = () => { const [a, b] = Array.from(fingers.values()); return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) }; };
  const pinch = () => { const mid = middle(); return { kind: 'pinch', x: mid.x, y: mid.y, gap: mid.gap, scale: scale, ox: offsetX, oy: offsetY, moved: true }; };
  /** Nothing is being held any more: whatever was under way is over. */
  function letGo() {
    if (settle) settle();
    fingers.clear(); touch = null; lastTap = null; wanted = false;
    stage.classList.remove('drag'); slideTo(slide, 0); spare.hidden = true;
  }
  /** The photo follows the finger, with the one it is making way for beside it. */
  function pull(dx) {
    const by = dx < 0 ? 1 : -1, index = neighbour(by);
    if (index < 0) { spare.hidden = true; slideTo(slide, dx * 0.3); return; }
    fillSlide(spare, photoList[index]);
    spare.hidden = false; slideTo(spare, by * apart() + dx); slideTo(slide, dx);
  }
  /** Let go of a swipe: on to the next photo, or back to this one. */
  function glide(dx, go) {
    const by = dx < 0 ? 1 : -1, index = go ? neighbour(by) : -1;
    void stage.offsetWidth;
    stage.classList.add('glide');
    slideTo(slide, index >= 0 ? -by * apart() : 0);
    if (!spare.hidden) slideTo(spare, index >= 0 ? 0 : by * apart());
    const still = window.matchMedia('(prefers-reduced-motion:reduce)').matches;
    const timer = setTimeout(() => settle && settle(), still ? 0 : 250);
    settle = () => {
      clearTimeout(timer); settle = null;
      stage.classList.remove('glide');
      if (index >= 0) turnTo(index, by); else { slideTo(slide, 0); spare.hidden = true; if (go) stepPhoto(by); }
    };
  }
  stage.addEventListener('pointerdown', (event) => {
    byTouch = event.pointerType !== 'mouse';
    if (!byTouch && (event.button !== 0 || scale <= 1)) return;
    if (settle) settle();
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.size === 1) touch = { kind: scale > 1 ? 'pan' : 'wait', x: event.clientX, y: event.clientY, ox: offsetX, oy: offsetY, at: event.timeStamp, last: event.clientX, lastAt: event.timeStamp, speed: 0, moved: false, arrow: event.target.closest('.nav') };
    else { spare.hidden = true; slideTo(slide, 0); stage.classList.add('drag'); touch = pinch(); }
  });
  stage.addEventListener('pointermove', (event) => {
    const finger = fingers.get(event.pointerId);
    if (!finger || !touch) return;
    finger.x = event.clientX; finger.y = event.clientY;
    if (touch.kind === 'pinch') {
      const mid = middle(), box = stage.getBoundingClientRect(), next = clamp(touch.scale * mid.gap / touch.gap, 1, 4), by = next / touch.scale;
      const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
      scale = next;
      offsetX = mid.x - cx - (touch.x - cx - touch.ox) * by; offsetY = mid.y - cy - (touch.y - cy - touch.oy) * by;
      applyPhoto();
      return;
    }
    const dx = event.clientX - touch.x, dy = event.clientY - touch.y;
    if (!touch.moved) {
      if (Math.hypot(dx, dy) < (byTouch ? 10 : 3)) return;
      touch.moved = true;
      if (touch.kind === 'wait') touch.kind = Math.abs(dx) > Math.abs(dy) ? 'swipe' : 'none';
      if (touch.kind === 'none') return;
      stage.classList.add('drag');
      try { stage.setPointerCapture(event.pointerId); } catch (error) { /* the finger has already gone */ }
    }
    if (touch.kind === 'pan') { offsetX = touch.ox + dx; offsetY = touch.oy + dy; applyPhoto(); }
    if (touch.kind === 'swipe') {
      const took = event.timeStamp - touch.lastAt;
      if (took > 0) { touch.speed = (event.clientX - touch.last) / took; touch.last = event.clientX; touch.lastAt = event.timeStamp; }
      pull(dx);
    }
  });
  function lift(event) {
    if (!fingers.delete(event.pointerId) || !touch) return;
    if (touch.kind === 'pinch') {
      // Two of three fingers are left: measured afresh, so nothing jumps.
      if (fingers.size > 1) { touch = pinch(); return; }
      if (scale < 1.08) resetPhoto();
      // The finger still down carries on, moving the photo about.
      const left = Array.from(fingers.values())[0];
      touch = left ? { kind: scale > 1 ? 'pan' : 'none', x: left.x, y: left.y, ox: offsetX, oy: offsetY, moved: true } : null;
      if (!touch) stage.classList.remove('drag');
      return;
    }
    if (fingers.size) return;
    const done = touch; touch = null;
    stage.classList.remove('drag');
    const lost = event.type === 'pointercancel';
    if (done.kind === 'swipe') {
      const dx = event.clientX - done.x;
      // A finger that stopped before it lifted is not a flick.
      const speed = event.timeStamp - done.lastAt > 90 ? 0 : done.speed;
      const far = Math.abs(dx) > Math.min(90, stage.clientWidth * 0.22) && speed * dx >= 0;
      const flick = Math.abs(dx) > 16 && Math.abs(speed) > 0.35 && speed * dx > 0;
      glide(lost ? done.last - done.x : dx, !lost && (far || flick));
      return;
    }
    if (done.moved || lost || !byTouch || event.timeStamp - done.at > 300) return;
    // Soon after a quick swipe, Chrome keeps the click of a tap to itself.
    if (done.arrow) { arrowAt = event.timeStamp; stepPhoto(done.arrow.id === 'photoPrev' ? -1 : 1); return; }
    const again = lastTap && event.timeStamp - lastTap.at < 320 && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 40;
    lastTap = again ? null : { at: event.timeStamp, x: event.clientX, y: event.clientY };
    if (again) zoomTo(scale > 1 ? 1 : 2, event.clientX, event.clientY);
  }
  stage.addEventListener('pointerup', lift);
  stage.addEventListener('pointercancel', lift);

  const zoomBy = (step) => { scale = clamp(scale + step, 1, 4); applyPhoto(); };
  // Turned on its side, the edges of an enlarged photo are somewhere else.
  window.addEventListener('resize', () => { if (isOpen('viewer')) applyPhoto(); });
  el('viewerClose').addEventListener('click', closeOverlay);
  // The click of a tap that has already been answered, as the finger lifted.
  const arrowClick = (by) => (event) => { const answered = event.timeStamp - arrowAt < 500; arrowAt = 0; if (!answered) stepPhoto(by); };
  el('photoPrev').addEventListener('click', arrowClick(-1));
  el('photoNext').addEventListener('click', arrowClick(1));
  el('viewerPick').addEventListener('click', () => { const file = photoList[photoIndex]; if (file) togglePick(file); });
  el('zoomIn').addEventListener('click', () => zoomBy(0.5));
  el('zoomOut').addEventListener('click', () => zoomBy(-0.5));
  // Two taps of a finger are counted above; some phones send this for them too.
  stage.addEventListener('dblclick', (event) => { if (!byTouch && event.target.id === 'viewerImage') zoomTo(scale > 1 ? 1 : 2, event.clientX, event.clientY); });
  stage.addEventListener('wheel', (event) => { event.preventDefault(); zoomBy(event.deltaY < 0 ? 0.25 : -0.25); }, { passive: false });

  // ── Holding a photo saves the original ─────────────────────────────────
  // The grid and the viewer show light copies: a thumbnail, or a display copy
  // at most 3072 px wide, chosen for the screen. Held on a phone ("Save image",
  // "Download image") or right-clicked on a computer, a picture is saved as the
  // copy on screen, so a client who saved that way took home a small picture
  // instead of the photograph. On a link that offers downloads, those gestures
  // fetch the original through the Download route instead. A portfolio link
  // offers no original, so it keeps the browser's own menu.
  if (initial.downloads) {
    let savedAt = 0, press = null;
    // Set on an iPhone that can: hands one photo or film to the share sheet,
    // the only way into Photos. false when this file has to go another way.
    let toPhotos = null;
    const heldFile = (target) => {
      const img = target && target.closest ? target.closest('img') : null;
      if (!img) return null;
      if (img.id === 'viewerImage') return el('viewer').classList.contains('open') ? photoList[photoIndex] || null : null;
      return fileOf.get(img) || null;
    };
    // One original, from a hold or from a Download button.
    const saveFile = async (file) => {
      if (!file || !file.downloadUrl) return;
      // Messenger and the like save nothing but the copy on screen.
      if (inApp) { tell('To save the full-quality original, open this page in Safari or Chrome.'); return; }
      if (toPhotos && toPhotos(file)) return;
      // Asked first: a link that is refused replaces the gallery with the
      // refusal, and the client has lost their place.
      let status = 0;
      try { status = (await fetch(fileDownload(file) + '?check=1', { credentials: 'omit' })).status; } catch (error) { status = 0; }
      if (status === 429) { tell('Downloads are paused right now. Try again later, or ask your photographer.'); return; }
      if (!status) { tell('That did not start. Check your connection and try again.'); return; }
      if (status >= 400) { tell('That file can’t be downloaded right now. Ask your photographer for a new link.'); return; }
      const a = document.createElement('a'); a.href = fileDownload(file); a.hidden = true;
      document.body.append(a); a.click(); a.remove();
      tell('Downloading the original · ' + file.originalName);
    };
    const saveOriginal = (file) => {
      // One hold on Android is both a long press and a context menu.
      if (Date.now() - savedAt < 1500) return;
      savedAt = Date.now();
      saveFile(file);
    };
    // Opened in a new tab or saved by name, a link is still a link.
    const plainClick = (event) => !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey);
    el('viewerDownload').addEventListener('click', (event) => { if (plainClick(event)) { event.preventDefault(); saveFile(photoList[photoIndex]); } });
    el('videoDownload').addEventListener('click', (event) => { if (plainClick(event)) { event.preventDefault(); el('video').pause(); saveFile(filmFile); } });
    document.addEventListener('contextmenu', (event) => {
      const file = heldFile(event.target); if (!file) return;
      event.preventDefault();
      if (press) press.fired = true;
      saveOriginal(file);
    });
    document.addEventListener('dragstart', (event) => { if (heldFile(event.target)) event.preventDefault(); });
    // iOS raises no context menu once the callout is off, so the hold is timed.
    document.addEventListener('touchstart', (event) => {
      if (press) clearTimeout(press.timer);
      press = null;
      if (event.touches.length !== 1) return;
      const file = heldFile(event.target);
      // Holding still on a zoomed photo is looking closely, not saving.
      if (!file || (event.target.id === 'viewerImage' && scale > 1)) return;
      const touch = event.touches[0];
      const held = { x: touch.clientX, y: touch.clientY, fired: false, timer: 0 };
      held.timer = setTimeout(() => { held.fired = true; saveOriginal(file); }, 550);
      press = held;
    }, { passive: true });
    document.addEventListener('touchmove', (event) => {
      if (!press) return;
      const touch = event.touches[0];
      if (event.touches.length !== 1 || Math.hypot(touch.clientX - press.x, touch.clientY - press.y) > 10) { clearTimeout(press.timer); press = null; }
    }, { passive: true });
    document.addEventListener('touchend', (event) => {
      if (!press) return;
      clearTimeout(press.timer);
      // A hold that saved does not also open the photo it was on.
      if (press.fired && event.cancelable) event.preventDefault();
      press = null;
    }, { passive: false });
    document.addEventListener('touchcancel', () => { if (press) clearTimeout(press.timer); press = null; });

    // ── Phones save one file at a time ─────────────────────────────────────
    // A phone has nothing to open a zip with, so there "Download all" and the
    // picks' Download save every file on its own instead. Android keeps them in
    // Download, which its gallery shows. Safari saves a download to Files, and
    // only the share sheet reaches Photos, so an iPhone saves its photos and
    // films there a batch at a time, one tap a batch: the share sheet opens
    // only from a tap. Computers keep the zip.
    const ua = navigator.userAgent;
    const phone = /Android|iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (phone) {
      const ios = !/Android/i.test(ua);
      const SAVE_FILES = 100, SAVE_BYTES = 500 * 1024 * 1024, SAVE_MIN = 120 * 1024 * 1024, FETCH_MAX = 400 * 1024 * 1024;
      // Originals are fetched three at a time. An original nobody has
      // downloaded yet comes to the host from storage overseas at under a
      // megabyte a second, however fast the phone's own line is; one after
      // another, ten photographs were four minutes of "Preparing" before the
      // first could be saved, with a bar that moved once a photograph. Three
      // arrive in about the time one did.
      // Nothing is waited on for ever, either: a request with no answer within
      // FIRST_MS, or a download gone quiet for QUIET_MS (a dropped signal, a
      // phone that was put away), is dropped and asked for again.
      // The exception is a place in line: the host lets one visitor have only so
      // many at once, and on a shared connection somebody else's films may hold
      // them all. It is asked again for TURNS answers of up to 25 s each.
      const AT_ONCE = 3, FIRST_MS = 45000, QUIET_MS = 30000, TURNS = 40;
      const saver = el('saver'), go = el('saverGo'), stop = el('saverStop');
      let job = null, before = null;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
      const width = (done, total) => (total ? Math.min(100, Math.round((done / total) * 100)) + '%' : '0%');
      const show = (title, text, done, total) => {
        el('saverTitle').textContent = title; el('saverText').textContent = text;
        el('saverFill').style.width = width(done, total);
        say(text);
      };
      // The same line and bar, moved as the bytes arrive: several times a
      // second, so it is not read out the way a new step is.
      const tick = (text, done, total) => { el('saverText').textContent = text; el('saverFill').style.width = width(done, total); };
      const megabytes = (bytes) => { const mb = bytes / 1048576; return mb >= 1024 ? (mb / 1024).toFixed(1) + ' GB' : Math.round(mb) + ' MB'; };
      const sizeOf = (files) => files.reduce((sum, file) => sum + (file.sizeBytes || 0), 0);
      const hint = (text) => { el('saverHint').textContent = text; };
      // One save holds every photograph of it in the phone's memory at once.
      // How much a phone will hold is not something Safari tells a page: asked
      // for too much, it ends the page without a word. So the page notes what
      // it is holding and clears the note when it lets go in the ordinary way.
      // A note still there on the next visit means the page died holding that
      // much, and this phone is asked for half of it for the next month.
      const kept = {
        get: (key) => { try { return localStorage.getItem(key); } catch (error) { return null; } },
        set: (key, value) => { try { localStorage.setItem(key, value); } catch (error) { /* nowhere to keep it */ } },
        drop: (key) => { try { localStorage.removeItem(key); } catch (error) { /* nothing kept */ } },
      };
      const HELD = 'virgo-save-held', LIMIT = 'virgo-save-limit', LIMIT_MS = 30 * 86400000;
      const saveLimit = () => {
        const [most, since] = (kept.get(LIMIT) || '').split(':').map(Number);
        return most >= SAVE_MIN && most < SAVE_BYTES && Date.now() - since < LIMIT_MS ? most : SAVE_BYTES;
      };
      const lowerLimit = (held) => kept.set(LIMIT, Math.max(SAVE_MIN, Math.floor(Math.min(held, saveLimit()) / 2)) + ':' + Date.now());
      // Leaving the page is letting go in the ordinary way.
      window.addEventListener('pagehide', () => kept.drop(HELD));
      // Whatever is still on its way is let go of, not left to finish unseen.
      const drop = (current) => { Array.from(current.pulls).forEach((pull) => pull.abort()); current.pulls.clear(); };
      const finish = (title, text) => { kept.drop(HELD); if (job) { job.stopped = true; drop(job); if (job.release) job.release(); } go.hidden = true; stop.textContent = 'Done'; hint(''); show(title, text, 1, 1); };
      const close = () => {
        kept.drop(HELD);
        if (job) { job.stopped = true; drop(job); if (job.cancel) job.cancel(); if (job.release) job.release(); }
        job = null; saver.classList.remove('open'); layers();
        if (before && before.isConnected) before.focus({ preventScroll: true });
        before = null;
      };
      stop.addEventListener('click', close);
      const sharesFiles = () => { try { return !!(navigator.share && navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.jpg', { type: 'image/jpeg' })] })); } catch (error) { return false; } };
      const saveName = (file) => file.downloadName || file.originalName || 'Virgo file';
      // Chrome saves the first file, then asks once whether this site may
      // download several; the rest wait on that answer, so the page says so.
      const KEEP = 'Keep this page open until it finishes.' + (ios ? '' : ' If your browser asks to download multiple files, tap Allow.');
      const IN_LINE = 'Waiting for other downloads on this connection to finish…';
      const pausing = async () => { hint('Taking a short pause, then carrying on…'); await wait(20000); hint(KEEP); };

      // One page of the list. A limit (the page's own, or the photographer's
      // monthly allowance) is a 429; the first kind lifts within the minute,
      // so it is waited out. No answer at all is asked for again.
      async function listing(url, current) {
        for (let tries = 0; ; tries++) {
          const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
          const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, FIRST_MS);
          if (ctrl) current.pulls.add(ctrl);
          let status = 0;
          try {
            const response = await fetch(url, ctrl ? { credentials: 'omit', signal: ctrl.signal } : { credentials: 'omit' });
            if (response.ok) return await response.json();
            status = response.status;
          } catch (error) { status = 0; }
          finally { clearTimeout(timer); if (ctrl) current.pulls.delete(ctrl); }
          if (current.stopped || tries >= 2 || (status && status !== 429)) throw new Error('list');
          if (status === 429) await pausing(); else await wait(1500);
        }
      }
      async function everyFile(picked, current) {
        const files = []; let cursor = null;
        do {
          const p = new URLSearchParams(); p.set('limit', '100');
          if (picked) p.set('picked', 'true');
          if (cursor) p.set('cursor', cursor);
          const page = await listing(base + '/data?' + p.toString(), current);
          page.files.forEach((file) => { if (file.downloadUrl) files.push(file); });
          cursor = page.nextCursor;
          show('Getting ready', 'Finding your files… ' + files.length, 0, 0);
        } while (cursor && !current.stopped);
        return files;
      }
      // One original's bytes, once. XMLHttpRequest rather than fetch: it says
      // how much has arrived, which is what moves the bar and what tells a
      // slow download from a dead one, and it keeps the bytes as one blob.
      const pull = (file, current, onBytes) => new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        let timer = 0, got = 0;
        const arm = (ms) => { clearTimeout(timer); timer = setTimeout(() => xhr.abort(), ms); };
        const end = (settle, value) => { clearTimeout(timer); current.pulls.delete(xhr); settle(value); };
        xhr.open('GET', fileDownload(file) + '?page=1'); xhr.responseType = 'blob';
        xhr.onreadystatechange = () => {
          if (xhr.readyState !== 2) return;
          arm(QUIET_MS);
          // Its turn has come: the page is not waiting any more.
          if (xhr.status === 200 && el('saverHint').textContent === IN_LINE) hint(KEEP);
        };
        xhr.onprogress = (event) => { arm(QUIET_MS); onBytes(event.loaded - got); got = event.loaded; };
        xhr.onload = () => end(resolve, { status: xhr.status, blob: xhr.response, inLine: xhr.getResponseHeader('X-In-Line') === '1' });
        xhr.onerror = xhr.onabort = () => end(reject, new Error('cut'));
        current.pulls.add(xhr); arm(FIRST_MS); xhr.send();
      });
      // The original, asked for up to three times. onBytes hears every byte
      // as it arrives, and hears them taken back when a try is thrown away.
      async function original(file, current, onBytes) {
        for (let tries = 0, turns = 0; ; tries++) {
          if (current.stopped) throw new Error('cut');
          let counted = 0, got = null;
          const count = (bytes) => { counted += bytes; if (onBytes) onBytes(bytes); };
          try { got = await pull(file, current, count); } catch (error) { got = null; }
          // Nothing is wrong with the file, so this costs it no try.
          if (got && got.inLine && turns < TURNS) { turns++; tries--; if (onBytes) onBytes(-counted); hint(IN_LINE); await wait(1500); continue; }
          if (got && got.status >= 200 && got.status < 300) {
            // The host sends the bytes as octet-stream; Photos needs the real type.
            return new File([got.blob], saveName(file), { type: file.contentType || got.blob.type || 'application/octet-stream' });
          }
          if (onBytes && counted) onBytes(-counted);
          // 429 is a limit, waited out. 5xx is the host or its storage having
          // a bad moment, the same as no answer: asked for again. Anything
          // else is about this file, and asking again would not change it.
          const limited = !!got && got.status === 429;
          if (got && !limited && got.status < 500) throw new Error('file');
          if (current.stopped || tries >= 2) throw new Error(limited ? 'paused' : 'cut');
          if (limited) await pausing(); else await wait(1500);
        }
      }
      const handOver = (href, name) => { const a = document.createElement('a'); a.href = href; a.download = name; a.hidden = true; document.body.append(a); a.click(); a.remove(); };

      // Android, and an iPhone too old to share files: one download after
      // another, the next few already on their way while one is handed over.
      async function downloadEach(files, current) {
        const total = sizeOf(files);
        let done = 0, failed = 0, bytes = 0, label = '';
        const onBytes = (n) => { bytes += n; if (label) tick(label, bytes, total); };
        for (let start = 0; start < files.length && !current.stopped; start += AT_ONCE) {
          const group = files.slice(start, start + AT_ONCE);
          // Past FETCH_MAX a film is too much to hold; the browser fetches it.
          const pulls = group.map((file) => ((file.sizeBytes || 0) > FETCH_MAX ? null : original(file, current, onBytes).then((ready) => ({ ready }), (error) => ({ error }))));
          for (let i = 0; i < group.length && !current.stopped; i++) {
            const file = group[i], name = saveName(file);
            label = 'Saving ' + (start + i + 1) + ' of ' + files.length + ' · ' + name;
            show('Saving to your phone', label, total ? bytes : start + i, total || files.length);
            const got = pulls[i] ? await pulls[i] : null;
            if (current.stopped) return;
            if (got && got.ready) { const href = URL.createObjectURL(got.ready); handOver(href, name); setTimeout(() => URL.revokeObjectURL(href), 60000); done++; }
            else if (got && got.error && got.error.message === 'paused') throw got.error;
            // Refused outright: skip it. Cut off on the way, or too large to
            // hold: the browser can still fetch it itself.
            else if (got && got.error && got.error.message === 'file') failed++;
            else { handOver(fileDownload(file), name); bytes += file.sizeBytes || 0; done++; }
            await wait(700);
          }
        }
        if (current.stopped) return;
        const lost = failed ? ' ' + plural(failed, 'file', 'files') + ' could not be saved.' : '';
        if (!done) finish('Nothing saved', lost.trim());
        else if (ios) finish('Saved to your phone', plural(done, 'file', 'files') + ' saved. Find them in the Files app, in Downloads.' + lost);
        // Chrome holds all but the first until it is told Allow, and does not
        // tell the page: "saved" was said over a question still on screen.
        else if (done > 1) finish('Your browser is saving them', plural(done, 'file', 'files') + ' sent to your browser. If it asks to download multiple files, tap Allow: the rest are saved only then. They go to the Download folder in your gallery.' + lost);
        else finish('Saved to your phone', 'Find it in your gallery, in the Download folder.' + lost);
      }

      // iPhone: photos and films go to Photos through the share sheet.
      // The sheet's own name for the button that reaches Photos. It sits beside
      // “Save to Files”, which keeps the photographs out of Photos, so the page
      // has to name the right one exactly as iOS words it.
      const photosButton = (files) => {
        const films = files.filter((f) => (f.type || '').split('/')[0] === 'video').length;
        if (files.length === 1) return films ? 'Save Video' : 'Save Image';
        return 'Save ' + files.length + ' ' + (films === files.length ? 'Videos' : films ? 'Items' : 'Images');
      };
      // true: the sheet took them. false: stopped. 'refused': the sheet would
      // not open on this many. Closed without choosing is neither: the button
      // comes back for another go.
      const tapToSave = (files, part, current, done, total) => new Promise((resolve) => {
        current.cancel = () => resolve(false);
        const them = files.length === 1 ? 'it' : 'them';
        show('Ready to save' + part, 'Tap the button, then choose “' + photosButton(files) + '”. That puts ' + them + ' in Photos.', done, total);
        hint('“Save to Files” would keep ' + them + ' out of Photos.');
        go.textContent = 'Save ' + (files.length === 1 ? 'it' : 'all ' + files.length) + ' to Photos'; go.hidden = false;
        go.onclick = () => {
          go.hidden = true;
          navigator.share({ files }).then(() => resolve(true), (error) => {
            if (current.stopped) return;
            if (error && error.name === 'AbortError') { go.hidden = false; return; }
            resolve('refused');
          });
        };
      });
      // The whole album in one save: one tap, one sheet. It is cut into parts
      // only past what one save may hold (saveLimit), and a part is fetched
      // only once the one before it has been saved, so the phone never holds
      // more than one.
      async function shareInBatches(files, current) {
        const media = files.filter((f) => (kindOf(f) === 'image' || kindOf(f) === 'video') && (f.sizeBytes || 0) <= FETCH_MAX);
        const left = files.length - media.length;
        const total = sizeOf(media);
        let saved = 0, failed = 0, bytes = 0, settled = 0, paused = false;
        // The page died holding a save last time: ask this phone for half.
        const died = Number(kept.get(HELD));
        if (died > 0) { lowerLimit(died); kept.drop(HELD); }
        const limit = saveLimit();
        const parts = [];
        for (let at = 0; at < media.length;) {
          const part = []; let partBytes = 0;
          while (at + part.length < media.length && part.length < SAVE_FILES) {
            const next = media[at + part.length];
            if (part.length && partBytes + (next.sizeBytes || 0) > limit) break;
            part.push(next); partBytes += next.sizeBytes || 0;
          }
          parts.push({ files: part, bytes: partBytes }); at += part.length;
        }
        // "Preparing 4 of 17", then how much has arrived: the count is the photograph
        // being waited for, and the megabytes move for as long as anything is
        // arriving, which is what says it has not stopped.
        const line = () => 'Preparing ' + Math.min(media.length, settled + 1) + ' of ' + media.length + (total ? ' · ' + megabytes(bytes) + ' of ' + megabytes(total) : '');
        const onBytes = (n) => { bytes += n; tick(line(), total ? bytes : settled, total || media.length); };
        const bar = () => [total ? bytes : settled, total || media.length];
        // The sheet refused the set whole: the same files in two halves, a tap
        // each, and less asked of this phone from now on. Twice at most; a
        // sheet that refuses a quarter is refusing for some other reason.
        const saveSet = async (ready, label, depth) => {
          const result = await tapToSave(ready, label, current, bar()[0], bar()[1]);
          if (result === true) return ready.length;
          if (result !== 'refused' || ready.length < 2 || depth > 1 || current.stopped) return 0;
          lowerLimit(ready.reduce((sum, file) => sum + file.size, 0));
          const half = Math.ceil(ready.length / 2);
          const first = await saveSet(ready.slice(0, half), label, depth + 1);
          return current.stopped ? first : first + (await saveSet(ready.slice(half), label, depth + 1));
        };
        for (let p = 0; p < parts.length && !current.stopped && !paused; p++) {
          const batch = parts[p].files;
          const label = parts.length > 1 ? ' · part ' + (p + 1) + ' of ' + parts.length : '';
          const got = batch.map(() => null); let next = 0;
          if (parts[p].bytes) kept.set(HELD, String(parts[p].bytes));
          hint(KEEP + (parts.length > 1 ? ' This album saves in ' + parts.length + ' parts.' : ''));
          show('Getting photos ready' + label, line(), bar()[0], bar()[1]);
          const worker = async () => {
            while (next < batch.length && !current.stopped && !paused) {
              const i = next++;
              try { got[i] = await original(batch[i], current, onBytes); }
              catch (error) { if (error && error.message === 'paused') paused = true; else failed++; }
              settled++;
              if (!current.stopped) tick(line(), bar()[0], bar()[1]);
            }
          };
          await Promise.all(batch.slice(0, AT_ONCE).map(worker));
          if (current.stopped) return;
          // In the album's order, whichever arrived first.
          const ready = got.filter(Boolean);
          if (ready.length) {
            const took = await saveSet(ready, label, 0);
            if (current.stopped) return;
            saved += took; failed += ready.length - took;
          }
          kept.drop(HELD);
        }
        if (current.stopped) return;
        // The month ran out part way: what had arrived was still saved above.
        if (paused) { finish('Downloads are paused', (saved ? plural(saved, 'photo or film', 'photos and films') + ' saved. ' : '') + 'This gallery can’t send more downloads right now. Try again later, or ask your photographer.'); return; }
        // One photo from the viewer: straight back to it.
        if (files.length === 1 && saved) { close(); tell('Done. If you chose “' + photosButton([{ type: files[0].contentType }]) + '”, it is in Photos.'); return; }
        const notes = [];
        if (failed) notes.push(plural(failed, 'file', 'files') + ' could not be saved.');
        if (left) notes.push(plural(left, 'file', 'files') + ' (audio, documents or very large films) can’t go to Photos. Download ' + (left === 1 ? 'it' : 'those') + ' on a computer.');
        finish(saved ? 'Saved' : 'Nothing saved', (saved ? plural(saved, 'photo or film', 'photos and films') + ' saved. Look in Photos; if you chose “Save to Files”, they are in the Files app instead. ' : '') + notes.join(' '));
      }

      async function start(picked, only) {
        if (inApp) { tell('To save to your phone, open this page in Safari or Chrome.'); return; }
        if (job) return;
        const current = { stopped: false, cancel: null, release: null, pulls: new Set() };
        job = current;
        stop.textContent = 'Stop'; go.hidden = true; hint(KEEP);
        before = document.activeElement;
        saver.classList.add('open'); layers(); stop.focus({ preventScroll: true });
        show('Getting ready', 'Finding your files…', 0, 0);
        // A phone that sleeps mid-way stops the downloads with it. Asked for,
        // never waited on: the downloads must not hang on a phone that is slow
        // to answer, or never does.
        try {
          if (navigator.wakeLock) navigator.wakeLock.request('screen').then((lock) => {
            const release = () => { current.release = null; lock.release().catch(() => {}); };
            if (current.stopped) release(); else current.release = release;
          }, () => { /* refused (low power mode): carry on */ });
        } catch (error) { /* not offered: carry on */ }
        try {
          const files = only ? [only] : await everyFile(picked, current);
          if (current.stopped) return;
          if (!files.length) { finish('Nothing to save', 'There are no files to save here yet.'); return; }
          if (ios && sharesFiles()) await shareInBatches(files, current);
          else await downloadEach(files, current);
        } catch (error) {
          if (current.stopped) return;
          if (error && error.message === 'paused') finish('Downloads are paused', 'This gallery can’t send more downloads right now. Try again later, or ask your photographer.');
          else finish('That stopped part way', 'Check your connection and tap Download again.');
        }
      }
      toPhotos = (file) => {
        if (!ios || !['image', 'video'].includes(kindOf(file)) || (file.sizeBytes || 0) > FETCH_MAX || !sharesFiles()) return false;
        start(false, file);
        return true;
      };
      const grabAll = el('grabAll');
      if (grabAll) grabAll.addEventListener('click', (event) => { event.preventDefault(); start(false); });
      el('pickZip').addEventListener('click', (event) => { event.preventDefault(); start(true); });
    }
  }

  function openVideo(file) {
    const video = el('video'); video.replaceChildren();
    filmFile = file; el('videoNote').hidden = true;
    if (file.hlsUrl) { const s = document.createElement('source'); s.src = file.hlsUrl; s.type = 'application/vnd.apple.mpegurl'; video.append(s); }
    if (file.proxyUrl) { const s = document.createElement('source'); s.src = file.proxyUrl; s.type = 'video/mp4'; video.append(s); }
    else { const s = document.createElement('source'); s.src = file.url || ''; s.type = file.contentType || 'video/mp4'; video.append(s); if (file.contentType === 'video/quicktime') { const f = document.createElement('source'); f.src = file.url || ''; f.type = 'video/mp4'; video.append(f); } }
    video.poster = file.posterUrl || '';
    el('videoName').textContent = file.originalName;
    el('videoMeta').textContent = duration(file.durationMs);
    el('videoDownload').hidden = !file.downloadUrl;
    el('videoDownload').href = fileDownload(file);
    openOverlay('videoViewer', 'videoClose');
    video.load(); video.play().catch(() => {});
  }
  el('videoClose').addEventListener('click', closeOverlay);
  // A source that will not play hands over to the one after it; only when the
  // last has failed is there nothing to watch. Those errors do not bubble.
  el('video').addEventListener('error', (event) => {
    const video = el('video'), note = el('videoNote');
    if (!filmFile || !isOpen('videoViewer') || (event.target !== video && event.target !== video.lastElementChild)) return;
    note.textContent = filmFile.processingStatus === 'pending' ? 'This film is still being prepared. Try again in a few minutes.' : 'This film could not be played. Check your connection and try again' + (filmFile.downloadUrl ? ', or download it.' : '.');
    note.hidden = false;
  }, true);
  el('video').addEventListener('loadeddata', () => { el('videoNote').hidden = true; });

  // ── Audio ──────────────────────────────────────────────────────────────
  const audio = el('audio');
  // Known by the recording, not by its place in the list: the first in one
  // chapter is not the first in the next.
  function playAudio(list, index) {
    const file = list[index]; if (!file) return;
    queue = list;
    if (playing !== file.id) { playing = file.id; audio.src = file.url || ''; el('audioName').textContent = file.mediaTitle || file.originalName; el('dock').classList.add('open'); document.body.classList.add('has-dock'); }
    if (audio.paused) audio.play().catch(() => {}); else audio.pause();
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: file.mediaTitle || file.originalName, artist: file.mediaArtist || undefined, album: initial.album.name });
  }
  el('audioToggle').addEventListener('click', () => (audio.paused ? audio.play() : audio.pause()));
  const nextAudio = () => { if (queue.length) playAudio(queue, (queue.findIndex((file) => file.id === playing) + 1) % queue.length); };
  el('audioNext').addEventListener('click', nextAudio);
  audio.addEventListener('play', () => { el('audioToggle').textContent = 'Ⅱ'; el('audioToggle').setAttribute('aria-label', 'Pause'); paintSound(); });
  audio.addEventListener('pause', () => { el('audioToggle').textContent = '▶'; el('audioToggle').setAttribute('aria-label', 'Play'); paintSound(); });
  audio.addEventListener('ended', () => { if (queue.length > 1) nextAudio(); });
  audio.addEventListener('durationchange', () => { el('audioRange').max = String(audio.duration || 0); });
  audio.addEventListener('timeupdate', () => { el('audioRange').value = String(audio.currentTime); el('audioClock').textContent = clock(audio.currentTime) + ' / ' + clock(audio.duration); });
  el('audioRange').addEventListener('input', (event) => { audio.currentTime = Number(event.target.value); });

  document.addEventListener('keydown', (event) => {
    if (isOpen('saver')) { if (event.key === 'Escape') el('saverStop').click(); return; }
    if (event.key === 'Escape') closeOverlay();
    if (!isOpen('viewer') || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'ArrowLeft') stepPhoto(-1);
    if (event.key === 'ArrowRight') stepPhoto(1);
    if (event.key === '+') zoomBy(0.5);
    if (event.key === '-') zoomBy(-0.5);
    if (event.key === '0') resetPhoto();
    if ((event.key === 'p' || event.key === 'P') && picks.enabled) { const file = photoList[photoIndex]; if (file) togglePick(file); }
  });

  renderChapters(); renderKinds(); render(); renderPicks();
})();
</script></body></html>`;
}
