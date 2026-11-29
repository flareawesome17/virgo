import { proxyKeyFor } from './media-link.service';
import { posterKeyFor } from './film-poster.service';
import { scaleLongEdge } from './frame-scale';
import {
  PROBE_ENTRIES,
  PROXY_FILTER,
  displayShape,
  rotationOf,
} from './media-processing.service';

describe('media processing keys', () => {
  it('places posters beside their source without changing the ownership prefix', () => {
    expect(posterKeyFor('users/u/albums/2026/08/clip.mov')).toBe(
      'users/u/albums/2026/08/clip-poster.webp',
    );
  });

  it('places proxies beside their source without changing the ownership prefix', () => {
    expect(proxyKeyFor('users/u/albums/2026/08/clip.mov')).toBe(
      'users/u/albums/2026/08/clip-web.mp4',
    );
  });

  it('gives a proxy and its poster distinct keys', () => {
    const key = 'users/u/albums/2026/08/clip.mp4';
    expect(proxyKeyFor(key)).not.toBe(posterKeyFor(key));
  });
});

describe('PROXY_FILTER', () => {
  it('caps the long edge at 1280, measured on the decoded frame', () => {
    // iw and ih, never numbers worked out from the stored size: that size was
    // wrong for iPhone HDR films, and scaling to it stretched them sideways.
    expect(PROXY_FILTER).toBe(scaleLongEdge(1280));
    expect(PROXY_FILTER).toContain('max(iw,ih)');
    expect(PROXY_FILTER).not.toMatch(/scale=\d/);
  });
});

describe('rotationOf', () => {
  it('reads the rotation from whichever side-data entry carries it', () => {
    // An iPhone Dolby Vision film: the DOVI record comes first, and ffprobe
    // prints it as an empty object because only rotation was asked for.
    expect(rotationOf({ side_data_list: [{}, { rotation: -90 }] })).toBe(90);
  });

  it('reads a plain display matrix', () => {
    expect(rotationOf({ side_data_list: [{ rotation: 90 }] })).toBe(90);
    expect(rotationOf({ side_data_list: [{ rotation: 180 }] })).toBe(0);
    expect(rotationOf({ side_data_list: [{ rotation: -270 }] })).toBe(90);
  });

  it('falls back to the rotate tag of an older ffmpeg', () => {
    expect(rotationOf({ tags: { rotate: '90' } })).toBe(90);
    expect(rotationOf({ tags: { rotate: '0' } })).toBe(0);
  });

  it('is 0 when nothing says otherwise', () => {
    expect(rotationOf(undefined)).toBe(0);
    expect(rotationOf({})).toBe(0);
    expect(rotationOf({ side_data_list: [{}] })).toBe(0);
    expect(rotationOf({ tags: { rotate: 'sideways' } })).toBe(0);
  });
});

describe('displayShape', () => {
  it('turns a portrait phone film upright, whatever side data comes first', () => {
    expect(
      displayShape({ width: 1920, height: 1080, side_data_list: [{}, { rotation: -90 }] }),
    ).toEqual({ width: 1080, height: 1920 });
  });

  it('leaves a landscape film as stored', () => {
    expect(displayShape({ width: 1920, height: 1080 })).toEqual({ width: 1920, height: 1080 });
  });

  it('asks for the rotate tag, so the fallback has something to read', () => {
    expect(PROBE_ENTRIES).toContain('stream_tags=title,artist,rotate');
    expect(PROBE_ENTRIES).toContain('stream_side_data=rotation');
  });
});
