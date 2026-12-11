import { Script } from 'node:vm';
import { renderClientGallery } from './client-gallery.template';
import type { PublicAlbumView } from './album-share.service';

const view: PublicAlbumView = {
  album: { name: 'Reyes <script>alert(1)</script>', description: 'Private & ready' },
  part: null,
  kinds: ['image', 'video', 'audio'],
  sections: [{ id: 'sec-1', name: 'Ceremony <b>', count: 1 }],
  picks: { enabled: true, count: 0, sentAt: null },
  downloads: true,
  total: 1,
  totalBytes: 250 * 1024 * 1024,
  nextCursor: null,
  counts: { image: 1, video: 0, audio: 0 },
  files: [{
    id: '5b3c1c1e-6a2b-4c8e-9a51-2f6f0d0c7e11',
    url: 'https://media.example/photo.jpg',
    thumbUrl: 'https://media.example/photo-thumb.webp',
    posterUrl: null,
    proxyUrl: null,
    displaySources: [],
    hlsUrl: null,
    blurDataUrl: null,
    downloadUrl: 'https://media.example/download',
    downloadName: 'Album - 001.jpg',
    takenAt: '2026-03-14T16:42:05',
    createdAt: '2026-03-19T13:08:00.000Z',
    contentType: 'image/jpeg',
    sizeBytes: 1024,
    originalName: 'IMG_1042.jpg',
    width: 2000,
    height: 3000,
    durationMs: null,
    mediaTitle: null,
    mediaArtist: null,
    processingStatus: 'ready',
    sectionId: 'sec-1',
    picked: false,
  }],
};

describe('client gallery template', () => {
  it('gives a film with no poster the Virgo video icon, inlined so the CSP allows it', () => {
    const html = renderClientGallery(view, 'token-value', 'nonce-value');
    expect(html).toContain('const filmIcon = "data:image/svg+xml;base64,');
    expect(html).toContain("const icon = film && !file.posterUrl;");
    expect(html).toContain('.open img.film-icon{');
  });

  it('points downloads at the permanent route, not a pre-signed storage URL', () => {
    const html = renderClientGallery(view, 'token-value', 'nonce-value');
    expect(html).toContain("'/files/' + encodeURIComponent(file.id) + '/download'");
    expect(html).not.toContain('href = file.downloadUrl');
  });

  it('warns clients in an in-app browser that downloads need the real one', () => {
    expect(renderClientGallery(view, 'token-value', 'nonce-value', true)).toContain('Open in Safari');
    expect(renderClientGallery(view, 'token-value', 'nonce-value')).not.toContain('Open in Safari');
    expect(
      renderClientGallery({ ...view, downloads: false }, 'token-value', 'nonce-value', true),
    ).not.toContain('Open in Safari');
  });

  it('uses only the supplied nonce and safely serializes user text', () => {
    const html = renderClientGallery(view, 'token-value', 'nonce-value');
    expect(html).toContain('<script nonce="nonce-value">');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('Reyes &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('\\u003cscript\\u003ealert(1)\\u003c/script\\u003e');
  });

  it('does not add third-party scripts or unsafe DOM HTML writes', () => {
    const html = renderClientGallery(view, 'token-value', 'nonce-value');
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html).not.toContain('innerHTML');
    expect(html).not.toContain('eval(');
  });

  it('never puts a section name into the markup, only into escaped data', () => {
    const html = renderClientGallery(view, 'token-value', 'nonce-value');
    const bs = String.fromCharCode(92);
    expect(html).not.toContain('Ceremony <b>');
    expect(html).toContain('Ceremony ' + bs + 'u003cb' + bs + 'u003e');
    expect(html).toContain('id="chapters"');
  });

  it('offers chapters only when the album has sections', () => {
    const html = renderClientGallery({ ...view, sections: [] }, 'token-value', 'nonce-value');
    expect(html).not.toContain('id="chapters"');
  });

  it('never exposes an object key, which would name the owner', () => {
    const html = renderClientGallery(view, 'token-value', 'nonce-value');
    expect(html).not.toContain('"key"');
    expect(html).not.toContain('users/');
  });

  it('wires picking to the picks endpoints, relative to the page', () => {
    const html = renderClientGallery(view, 'token-value', 'nonce-value');
    expect(html).toContain("base + '/picks'");
    expect(html).toContain("base + '/picks/send'");
    expect(html).toContain('href="/s/token-value/picks/zip"');
  });

  it('offers the whole delivery, and says how big it is, on a client link', () => {
    const html = renderClientGallery(view, 'token-value', 'nonce-value');
    expect(html).toContain('Private delivery');
    // No .zip at the end of the address: Cloudflare would treat it as a
    // static file (see PublicAlbumController.downloadAll).
    expect(html).toContain('href="/s/token-value/zip"');
    expect(html).not.toMatch(/href="[^"]*\.zip"/);
    expect(html).toContain('250 MB');
  });

  it('offers nothing to download on a portfolio link, and no sizes', () => {
    // The gallery a public profile's album card opens: a stranger looking at
    // renditions, not a client taking delivery of files.
    const portfolio: PublicAlbumView = {
      ...view,
      picks: { enabled: false, count: 0, sentAt: null },
      downloads: false,
      totalBytes: 0,
      files: view.files.map((file) => ({ ...file, downloadUrl: null, sizeBytes: 0 })),
    };
    const html = renderClientGallery(portfolio, 'token-value', 'nonce-value');
    expect(html).toContain('<p class="eyebrow">Portfolio</p>');
    expect(html).not.toContain('Private delivery');
    expect(html).not.toContain('/s/token-value/zip');
    expect(html).not.toMatch(/\d+ MB|<1 MB|\d+\.\d GB/);
    // The viewers hide their download buttons for a file with no download
    // link, and the page makes `hidden` win over the buttons' own display.
    expect(html).toContain("el('viewerDownload').hidden = !file.downloadUrl;");
    expect(html).toContain("el('videoDownload').hidden = !file.downloadUrl;");
    expect(html).toContain('[hidden] { display:none !important; }');
  });

  it('keeps secondary text on the dark panel at a readable contrast', () => {
    const html = renderClientGallery(view, 'token-value', 'nonce-value');
    // The old page drew these at 40–52% white: 3.2–4.0 : 1 on the panel.
    expect(html).not.toMatch(/rgba\(255,255,255,\.(4\d|5[0-9])\)/);
    expect(html).toContain('--panel-muted:rgba(255,255,255,0.74)');
  });
});

describe('share page favicon', () => {
  it('carries the Virgo icon as an inline data URI', () => {
    const html = renderClientGallery(view, 'token-value', 'nonce-value');
    expect(html).toContain('<link rel="icon" type="image/png" href="data:image/png;base64,');
  });
});

describe('video player layout', () => {
  it('fits the video inside the stage so its controls are not clipped', () => {
    const html = renderClientGallery(view, 'token-value', 'nonce-value');
    expect(html).toContain('grid-template:minmax(0,1fr)/minmax(0,1fr)');
    expect(html).toMatch(/\.video\{width:100%;height:100%;[^}]*object-fit:contain/);
  });
});

describe('a link to part of the album', () => {
  it('says which section it is, and offers no chapter row', () => {
    const html = renderClientGallery({ ...view, part: { kind: 'section', name: 'Ceremony <b>' } }, 'token-value', 'nonce-value');
    expect(html).toContain('Private delivery · Ceremony &lt;b&gt;</p>');
    expect(html).toContain('<title>Reyes &lt;script&gt;alert(1)&lt;/script&gt; · Ceremony &lt;b&gt;</title>');
    expect(html).not.toContain('id="chapters"');
  });

  it('says it is a selection, and keeps the chapters its files are in', () => {
    const html = renderClientGallery({ ...view, part: { kind: 'files' } }, 'token-value', 'nonce-value');
    expect(html).toContain('Private delivery · A selection</p>');
    expect(html).toContain('id="chapters"');
  });

  it('says nothing extra on a whole-album link', () => {
    const html = renderClientGallery(view, 'token-value', 'nonce-value');
    expect(html).toContain('<p class="eyebrow">Private delivery</p>');
  });
});

describe('saving a photo by holding it', () => {
  // The page shows display copies; a browser's own "Save image" keeps those.
  it('turns a hold or a right-click into the original download on a client link', () => {
    const html = renderClientGallery(view, 'token-value', 'nonce-value');
    expect(html).toContain('-webkit-touch-callout:none');
    expect(html).toContain("document.addEventListener('contextmenu'");
    expect(html).toContain('a.href = fileDownload(file)');
    expect(html).toContain('Downloading the original');
  });

  it('leaves the browser its own menu on a portfolio link, which offers no original', () => {
    const html = renderClientGallery({ ...view, downloads: false }, 'token-value', 'nonce-value');
    expect(html).not.toContain('-webkit-touch-callout:none');
    expect(html).toContain('if (initial.downloads) {');
  });

  it('tells a client in an in-app browser where the original can be saved', () => {
    expect(renderClientGallery(view, 'token-value', 'nonce-value', true)).toContain('const inApp = true;');
    expect(renderClientGallery(view, 'token-value', 'nonce-value')).toContain('const inApp = false;');
  });
});

describe('saving everything on a phone', () => {
  const html = renderClientGallery(view, 'token-value', 'nonce-value');
  const script = /<script nonce="nonce-value">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';

  // The page's script is written inside a template string, where a stray
  // backslash or backtick breaks every button on the page at once.
  it('is a script that parses', () => {
    expect(script.length).toBeGreaterThan(1000);
    expect(() => new Script(script)).not.toThrow();
  });

  // One after another, ten uncached originals were minutes of "Preparing"
  // before the first could be saved.
  it('fetches the originals a few at a time, not one after another', () => {
    expect(script).toContain('const AT_ONCE = 3');
    expect(script).toContain('batch.slice(0, AT_ONCE).map(worker)');
  });

  it('drops a download that has gone quiet and asks for it again', () => {
    expect(script).toContain('timer = setTimeout(() => xhr.abort(), ms)');
    expect(script).toContain('xhr.onprogress = (event) => { arm(QUIET_MS)');
    expect(script).toContain("xhr.onerror = xhr.onabort = () => end(reject, new Error('cut'))");
  });

  it('shows the megabytes arriving, so a slow download is not taken for a stuck one', () => {
    expect(script).toContain("megabytes(bytes) + ' of ' + megabytes(total)");
  });

  it('does not wait on the screen wake lock before starting', () => {
    expect(script).toContain("navigator.wakeLock.request('screen').then(");
    expect(script).not.toContain('await navigator.wakeLock');
  });

  it('lets go of what is still arriving when the client taps Stop', () => {
    expect(script).toContain('job.stopped = true; drop(job); if (job.cancel) job.cancel();');
  });

  // iOS words the button by what is in the batch. Ten photographs were
  // announced as “Save 10 Items”; the sheet said “Save 10 Images”, and the
  // tap went to “Save to Files”, which keeps them out of Photos.
  it('names the Photos button the way the iPhone share sheet words it', () => {
    const source = /const photosButton = [\s\S]*?\n\s*\};/.exec(script)?.[0] ?? '';
    const photosButton = new Script('(() => {' + source + ' return photosButton; })()').runInNewContext() as (
      files: { type: string }[],
    ) => string;
    const photo = { type: 'image/jpeg' };
    const film = { type: 'video/mp4' };
    expect(photosButton([photo])).toBe('Save Image');
    expect(photosButton([film])).toBe('Save Video');
    expect(photosButton([photo, photo, photo])).toBe('Save 3 Images');
    expect(photosButton([film, film])).toBe('Save 2 Videos');
    expect(photosButton([photo, film, photo])).toBe('Save 3 Items');
    expect(script).toContain("hint('“Save to Files” would keep ' + them + ' out of Photos.');");
  });

  // Ten at a time meant a tap and a sheet every ten photographs. The album is
  // one save now, cut into parts only past what one save may hold.
  it('saves the whole album in one step, not ten photographs at a time', () => {
    expect(script).not.toContain('BATCH_FILES');
    expect(script).toContain('part.length < SAVE_FILES');
    expect(script).toContain("go.textContent = 'Save ' + (files.length === 1 ? 'it' : 'all ' + files.length) + ' to Photos'");
  });

  // Safari ends a page that holds too much without a word, so the page cannot
  // ask first. What it can do is not ask the same phone for as much again.
  it('asks a phone that died holding a save for half as much from then on', () => {
    const limits = /const SAVE_FILES = [^;]*;/.exec(script)?.[0] ?? '';
    const source = /const kept = \{[\s\S]*?const lowerLimit = [^\n]*\n/.exec(script)?.[0] ?? '';
    const store = new Map<string, string>();
    const localStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, String(value)),
      removeItem: (key: string) => void store.delete(key),
    };
    const { saveLimit, lowerLimit } = new Script(
      '(() => {' + limits + source + ' return { saveLimit, lowerLimit }; })()',
    ).runInNewContext({ localStorage }) as { saveLimit: () => number; lowerLimit: (held: number) => void };
    const MB = 1024 * 1024;
    expect(saveLimit()).toBe(500 * MB);
    lowerLimit(306 * MB);
    expect(saveLimit()).toBe(153 * MB);
    // Never below what is known to work.
    lowerLimit(153 * MB);
    expect(saveLimit()).toBe(120 * MB);
    // A phone whose storage cannot be written is simply asked for the usual.
    store.clear();
    expect(saveLimit()).toBe(500 * MB);
    expect(script).toContain("if (died > 0) { lowerLimit(died); kept.drop(HELD); }");
  });
});
