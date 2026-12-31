// Criterion (AC#6): GET /api/balances returns one entry per person by rising person_id.
// A balance = paid in expenses - owed in expenses + payments made - payments received;
// all balances add up to 0.
import { describe, it, expect } from 'vitest';
import { computeBalances } from '../../src/domain';

function makeState(peopleOrder: number[]) {
  const names: Record<number, string> = { 1: 'Ann', 2: 'Bob', 3: 'Cy' };
  return {
    people: peopleOrder.map((id) => ({ id, name: names[id] })),
    expenses: [
      {
        id: 1,
        description: 'Dinner',
        paid_by: 1,
        amount_cents: 1000,
        participants: [
          { person_id: 1, shares: 1, owes_cents: 334 },
          { person_id: 2, shares: 1, owes_cents: 333 },
          { person_id: 3, shares: 1, owes_cents: 333 },
        ],
      },
    ],
    payments: [{ id: 1, from: 2, to: 1, amount_cents: 100 }],
  };
}

describe('computeBalances', () => {
  it('combines paid, owed and payments into balance_cents', () => {
    const result = computeBalances(makeState([1, 2, 3]) as any);
    expect(result).toEqual([
      { person_id: 1, name: 'Ann', balance_cents: 566 },
      { person_id: 2, name: 'Bob', balance_cents: -233 },
      { person_id: 3, name: 'Cy', balance_cents: -333 },
    ]);
  });

  it('sums all balances to 0', () => {
    const result = computeBalances(makeState([1, 2, 3]) as any);
    expect(result.reduce((s: number, b: any) => s + b.balance_cents, 0)).toBe(0);
  });

  it('orders entries by rising person_id', () => {
    const result = computeBalances(makeState([3, 1, 2]) as any);
    expect(result.map((b: any) => b.person_id)).toEqual([1, 2, 3]);
  });

  it('returns 0 balance for a person with no activity', () => {
    const result = computeBalances({
      people: [{ id: 1, name: 'Ann' }],
      expenses: [],
      payments: [],
    } as any);
    expect(result).toEqual([{ person_id: 1, name: 'Ann', balance_cents: 0 }]);
  });
});
