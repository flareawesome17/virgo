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
    expect(html).toContain('const hasIcon = (file) => isFilm(file) && !file.posterUrl;');
    expect(html).toContain('.open img.film-icon{');
  });

  it('points downloads at the permanent route, not a pre-signed storage URL', () => {
    const html = renderClientGallery(view, 'token-value', 'nonce-value');
    expect(html).toContain("'/files/' + encodeURIComponent(file.id) + '/download'");
    expect(html).not.toContain('href = file.downloadUrl');
  });

  it('knows a place in line from a file that failed', () => {
    // The header downloadOne answers with; without it, somebody else's films
    // on the same Wi-Fi used up a photograph's three tries.
    expect(renderClientGallery(view, 'token-value', 'nonce-value')).toContain("xhr.getResponseHeader('X-In-Line') === '1'");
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

describe('fetching a delivery for the share sheet', () => {
  const html = renderClientGallery(view, 'token-value', 'nonce-value');

  it('says it is the page asking, so it is never sent on to storage it cannot read', () => {
    expect(html).toContain("xhr.open('GET', fileDownload(file) + '?page=1')");
  });

  it('asks again when the host is having trouble, and waits out only a limit', () => {
    expect(html).toContain("if (got && !limited && got.status < 500) throw new Error('file');");
    expect(html).toContain("throw new Error(limited ? 'paused' : 'cut');");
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

describe('the grid as more photos load', () => {
  const html = renderClientGallery(view, 'token-value', 'nonce-value');
  const script = /<script nonce="nonce-value">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';

  type File = { id: string; width: number; height: number; contentType: string };
  type Day = { files: File[]; cols: { height: number }[] };

  /** The page's own placing of tiles, with stand-ins for the document. */
  const placer = () => {
    const kind = /const isFilm = [\s\S]*?(?=\n  function tile\()/.exec(script)?.[0] ?? '';
    const heights = /const heightOf = [^\n]*/.exec(script)?.[0] ?? '';
    const put = /function putTile\([\s\S]*?\n  }/.exec(script)?.[0] ?? '';
    return new Script(`(() => {
      const kindOf = (file) => file.contentType.split('/')[0];
      const clamp = (value, least, most) => Math.min(most, Math.max(least, value));
      const tiles = new Map(), tile = (file) => ({ file });
      ${kind}
      ${heights}
      ${put}
      const day = { files: [], cols: [0, 1].map(() => ({ height: 0, node: { append() {} } })) };
      const add = (files) => files.forEach((file) => { day.files.push(file); putTile(day, file); });
      const columns = () => day.files.map((file) => day.cols.indexOf(tiles.get(file.id).col));
      return { add, columns, day };
    })()`).runInNewContext() as { add: (files: File[]) => void; columns: () => number[]; day: Day };
  };
  // Portraits and landscapes mixed, the way an album comes.
  const photos = (from: number, count: number): File[] =>
    Array.from({ length: count }, (_, i) => {
      const upright = (from + i) % 3 !== 0;
      return { id: 'p' + (from + i), width: upright ? 2000 : 3000, height: upright ? 3000 : 2000, contentType: 'image/jpeg' };
    });

  // CSS columns share the whole list out again when it grows: half the photos
  // on screen changed sides each time another page of sixty loaded.
  it('leaves every photo already placed in its column', () => {
    const { add, columns } = placer();
    add(photos(0, 60));
    const before = columns();
    add(photos(60, 60));
    expect(columns().slice(0, 60)).toEqual(before);
    expect(columns()).toHaveLength(120);
    expect(html).not.toMatch(/\.grid\{columns/);
    expect(script).not.toMatch(/function render\(\) \{\s*room\.replaceChildren\(\)/);
  });

  it('reads across, and keeps the columns level', () => {
    const { add, columns, day } = placer();
    add(photos(1, 2));
    expect(columns()).toEqual([0, 1]);
    add(photos(3, 57));
    // Within one upright photo of each other.
    expect(Math.abs(day.cols[0].height - day.cols[1].height)).toBeLessThan(1.6);
  });

  it('marks a pick on its own tile, without building the gallery again', () => {
    const toggle = /async function togglePick[\s\S]*?\n  }\n/.exec(script)?.[0] ?? '';
    expect(toggle).toContain('paintPick(file); renderPicks(); syncViewerPick();\n    try {');
  });
});

describe('the photo viewer', () => {
  const html = renderClientGallery(view, 'token-value', 'nonce-value');
  const script = /<script nonce="nonce-value">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';

  // Left to the browser, a finger on the photo is taken away after its first
  // move (pointercancel), and a pinch enlarges the page.
  it('takes touches itself, and answers a finger the browser takes away', () => {
    expect(html).toContain('.photos{touch-action:none}');
    expect(html).toContain('id="photoStage" class="stage photos"');
    expect(script).toContain("stage.addEventListener('pointercancel', lift)");
  });

  it('keeps both arrows above the photo, so Previous can be tapped', () => {
    const at = (id: string) => html.indexOf('id="' + id + '"');
    expect(at('photoPrev')).toBeGreaterThan(at('viewerImage'));
    expect(at('photoPrev')).toBeGreaterThan(at('slideB'));
    expect(at('photoNext')).toBeGreaterThan(at('slideB'));
  });

  // "2 / 57" on an album of 220, and Next at 57 went back to the first.
  it('goes round to the first photo only once the whole album has loaded', () => {
    const source = /function neighbour\([\s\S]*?\n  }/.exec(script)?.[0] ?? '';
    const neighbour = (index: number, count: number, cursor: string | null, by: number) =>
      new Script(`(() => { const photoList = { length: ${count} }, photoIndex = ${index}, state = { cursor: ${JSON.stringify(cursor)} }; ${source} return neighbour(${by}); })()`).runInNewContext() as number;
    expect(neighbour(3, 57, 'more', 1)).toBe(4);
    expect(neighbour(56, 57, 'more', 1)).toBe(-1);
    expect(neighbour(0, 57, 'more', -1)).toBe(-1);
    expect(neighbour(56, 57, null, 1)).toBe(0);
    expect(neighbour(0, 57, null, -1)).toBe(56);
    expect(neighbour(0, 1, null, 1)).toBe(-1);
  });
});

describe('saving one photo', () => {
  const html = renderClientGallery(view, 'token-value', 'nonce-value');
  const script = /<script nonce="nonce-value">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
  const save = /const saveFile = async[\s\S]*?\n    };/.exec(script)?.[0] ?? '';

  // Safari puts a plain download in Files; only the share sheet reaches Photos.
  it('goes to Photos on an iPhone before it falls back to a download', () => {
    expect(save.indexOf('toPhotos(file)')).toBeGreaterThan(0);
    expect(save.indexOf('toPhotos(file)')).toBeLessThan(save.indexOf('a.href = fileDownload(file)'));
    expect(script).toContain('saveFile(photoList[photoIndex])');
    expect(script).toContain('saveFile(filmFile)');
  });

  it('asks whether the download is allowed before following the link', () => {
    expect(save.indexOf("'?check=1'")).toBeGreaterThan(0);
    expect(save.indexOf("'?check=1'")).toBeLessThan(save.indexOf('a.click()'));
    expect(save).toContain('Downloads are paused right now');
  });

  // Chrome holds every file after the first until Allow is tapped, and does
  // not tell the page.
  it('does not say several files are saved while Chrome may still be asking', () => {
    expect(script).toContain('Your browser is saving them');
    expect(script).toContain('tap Allow: the rest are saved only then');
  });
});
