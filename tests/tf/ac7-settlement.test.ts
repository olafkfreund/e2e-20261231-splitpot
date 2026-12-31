// Criterion (AC#7): GET /api/settlement computed as stated: while a balance is not 0,
// the person with the lowest balance pays the person with the highest balance the
// smaller of the two amounts (without sign); among equal balances the smallest id is
// taken; the list is in the order the steps happen. It is [] when every balance is 0.
import { describe, it, expect } from 'vitest';
import { computeSettlement } from '../../src/domain';

type Bal = { person_id: number; balance_cents: number };
const bal = (...pairs: Array<[number, number]>): Bal[] =>
  pairs.map(([person_id, balance_cents]) => ({ person_id, balance_cents }));

describe('computeSettlement', () => {
  it('returns [] when every balance is 0', () => {
    expect(computeSettlement(bal([1, 0], [2, 0], [3, 0]))).toEqual([]);
  });

  it('returns [] when there are no people', () => {
    expect(computeSettlement([])).toEqual([]);
  });

  it('pairs lowest balance with highest balance in step order', () => {
    const result = computeSettlement(bal([1, 300], [2, -100], [3, -200]));
    expect(result).toEqual([
      { from: 3, to: 1, amount_cents: 200 },
      { from: 2, to: 1, amount_cents: 100 },
    ]);
  });

  it('breaks ties among equal lowest balances by smallest id', () => {
    const result = computeSettlement(bal([1, -100], [2, -100], [3, 200]));
    expect(result).toEqual([
      { from: 1, to: 3, amount_cents: 100 },
      { from: 2, to: 3, amount_cents: 100 },
    ]);
  });

  it('breaks ties among equal highest balances by smallest id', () => {
    const result = computeSettlement(bal([1, 100], [2, 100], [3, -200]));
    expect(result).toEqual([
      { from: 3, to: 1, amount_cents: 100 },
      { from: 3, to: 2, amount_cents: 100 },
    ]);
  });
});
