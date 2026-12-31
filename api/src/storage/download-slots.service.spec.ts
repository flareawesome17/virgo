import { DOWNLOADS_PER_VISITOR, DownloadSlotsService } from './download-slots.service';

/** Takes every slot `visitor` has, and hands back what frees them. */
async function fill(slots: DownloadSlotsService, visitor: string) {
  const held: (() => void)[] = [];
  for (let i = 0; i < DOWNLOADS_PER_VISITOR; i++) held.push((await slots.take(visitor))!);
  return held;
}

describe('DownloadSlotsService', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('lets one visitor run so many at once and no more', async () => {
    const slots = new DownloadSlotsService();
    const held = await fill(slots, 'a');

    expect(held.every(Boolean)).toBe(true);
    await expect(slots.take('a')).resolves.toBeNull();
  });

  it('keeps one visitor’s downloads out of another’s count', async () => {
    const slots = new DownloadSlotsService();
    await fill(slots, 'a');

    await expect(slots.take('b')).resolves.toEqual(expect.any(Function));
  });

  it('gives a freed slot out again, once however often it is let go', async () => {
    const slots = new DownloadSlotsService();
    const [release] = await fill(slots, 'a');
    release();
    release();

    await expect(slots.take('a')).resolves.toEqual(expect.any(Function));
    await expect(slots.take('a')).resolves.toBeNull();
  });

  it('hands freed slots to whoever has waited longest', async () => {
    const slots = new DownloadSlotsService();
    const held = await fill(slots, 'a');
    const got: string[] = [];
    void slots.take('a', { waitMs: 1000 }).then((slot) => slot && got.push('first'));
    void slots.take('a', { waitMs: 1000 }).then((slot) => slot && got.push('second'));

    held[0]();
    await jest.advanceTimersByTimeAsync(0);
    expect(got).toEqual(['first']);
    // It went to the one waiting: a newcomer does not get it as well.
    await expect(slots.take('a')).resolves.toBeNull();

    held[1]();
    await jest.advanceTimersByTimeAsync(0);
    expect(got).toEqual(['first', 'second']);
  });

  it('stops waiting when the time is up, and leaves the line', async () => {
    const slots = new DownloadSlotsService();
    const [release] = await fill(slots, 'a');
    const late = slots.take('a', { waitMs: 1000 });
    await jest.advanceTimersByTimeAsync(1000);
    await expect(late).resolves.toBeNull();

    // Not handed to the one who has gone, which would lose it for good.
    release();
    await expect(slots.take('a')).resolves.toEqual(expect.any(Function));
  });

  it('forgets one who leaves while waiting', async () => {
    const slots = new DownloadSlotsService();
    const [release] = await fill(slots, 'a');
    const gone = new AbortController();
    const waiting = slots.take('a', { waitMs: 60_000, signal: gone.signal });
    gone.abort();
    await expect(waiting).resolves.toBeNull();
    expect(jest.getTimerCount()).toBe(0);

    release();
    await expect(slots.take('a')).resolves.toEqual(expect.any(Function));
  });

  it('gives nothing to one who had left before asking', async () => {
    const slots = new DownloadSlotsService();
    const gone = new AbortController();
    gone.abort();

    await expect(slots.take('a', { signal: gone.signal })).resolves.toBeNull();
    expect(slots.visitors).toBe(0);
  });

  it('remembers nobody once their downloads are over', async () => {
    const slots = new DownloadSlotsService();
    const held = await fill(slots, 'a');
    expect(slots.visitors).toBe(1);
    held.forEach((release) => release());

    expect(slots.visitors).toBe(0);
  });
});
