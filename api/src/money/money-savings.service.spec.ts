import type { DatabaseService } from '../database/database.service';
import { MoneySavingsService } from './money-savings.service';

/**
 * Putting a line of a saving right. The other side of these rules, adding a
 * line and removing one, is in the same service.
 */

const ME = 'me-1';
const SAVING = 'saving-1';
const LINE = 'line-1';

/** A saving with `balance` in it, whose line is `was`. */
function make({ was = 1000, balance = 1000, owned = true, line = true } = {}) {
  const tx = {
    query: jest.fn(async (sql: string, _args?: unknown[]) => {
      if (sql.includes('for update')) return { rows: owned ? [{ id: SAVING }] : [] };
      if (sql.includes('as balance')) return { rows: [{ balance: String(balance) }] };
      if (sql.startsWith('select amount_minor')) return { rows: line ? [{ amount_minor: String(was) }] : [] };
      return { rows: [] };
    }),
  };
  const db = { transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)) };
  const service = new MoneySavingsService(db as unknown as DatabaseService);
  jest.spyOn(service as unknown as { one: () => Promise<unknown> }, 'one').mockResolvedValue({ id: SAVING });
  const written = () => tx.query.mock.calls.find(([sql]) => sql.includes('update money_saving_moves'))?.[1];
  return { service, written };
}

describe('MoneySavingsService.updateMove', () => {
  it('changes only what was sent, and a note sent empty is cleared', async () => {
    const { service, written } = make();
    await service.updateMove(ME, SAVING, LINE, { note: null });
    expect(written()).toEqual([LINE, SAVING, 1000, true, null, null]);

    const day = make();
    await day.service.updateMove(ME, SAVING, LINE, { movedOn: '2026-12-01' });
    expect(day.written()).toEqual([LINE, SAVING, 1000, false, null, '2026-12-01']);
  });

  it('will not leave less than nothing in it', async () => {
    // 1,000 went in and 600 has come out since.
    const less = make({ was: 1000, balance: 400 });
    await expect(less.service.updateMove(ME, SAVING, LINE, { amountMinor: 500 })).rejects.toMatchObject({ status: 400 });
    expect(less.written()).toBeUndefined();
    await expect(make({ was: 1000, balance: 400 }).service.updateMove(ME, SAVING, LINE, { amountMinor: 600 })).resolves.toBeDefined();
    // Taking out more than there was.
    await expect(
      make({ was: -600, balance: 400 }).service.updateMove(ME, SAVING, LINE, { amountMinor: -1001 }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('finds neither somebody else’s saving nor another saving’s line', async () => {
    await expect(make({ owned: false }).service.updateMove(ME, SAVING, LINE, {})).rejects.toMatchObject({ status: 404 });
    await expect(make({ line: false }).service.updateMove(ME, SAVING, LINE, {})).rejects.toMatchObject({ status: 404 });
  });
});
