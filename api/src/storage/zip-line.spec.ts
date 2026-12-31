import { AGING_SECONDS, placeInLine, type WaitingZip } from './zip-line';

const NOW = new Date('2026-12-31T10:00:00Z');

/** `ago` in seconds: when it was put in line. */
const zip = (id: string, owner: string, files: number, ago = 0): WaitingZip => ({
  id,
  owner,
  files,
  queuedAt: new Date(NOW.getTime() - ago * 1000),
});

const places = (ids: string[], waiting: WaitingZip[], running: string[]) =>
  ids.map((id) => placeInLine(id, waiting, running, NOW));

describe('placeInLine', () => {
  it('puts an owner with nothing running ahead, then the smaller zips', () => {
    const waiting = [zip('big', 'o1', 5), zip('small', 'o1', 2), zip('other', 'o2', 8)];
    // o1 keeps a builder whichever of its builds finishes, so the other
    // owner's zip is next, biggest as it is; then o1's, smallest first.
    expect(places(['other', 'small', 'big'], waiting, ['o1', 'o1'])).toEqual([1, 2, 3]);
  });

  it('takes running builds to finish in the order they started', () => {
    const waiting = [zip('o2-small', 'o2', 1), zip('o1-bigger', 'o1', 2), zip('o3-big', 'o3', 10)];
    // o1's build is taken to finish first. That frees o1 while o2 still has a
    // builder, so o1's zip goes ahead of o2's smaller one. o3 has nothing
    // running but stays last: fairness holds back a busy owner, it does not
    // put an idle one ahead of smaller zips.
    expect(places(['o1-bigger', 'o2-small', 'o3-big'], waiting, ['o1', 'o2'])).toEqual([1, 2, 3]);
  });

  it('puts one that has waited long ahead of smaller, newer ones', () => {
    const waiting = [zip('new', 'o1', 1), zip('old', 'o2', 900, AGING_SECONDS + 1)];
    expect(places(['old', 'new'], waiting, [])).toEqual([1, 2]);
  });

  it('is 0 for one that is not waiting', () => {
    expect(placeInLine('gone', [zip('a', 'o1', 1)], ['o1'], NOW)).toBe(0);
  });
});
