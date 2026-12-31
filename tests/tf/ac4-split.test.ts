// AC#4: owes_cents of an expense add up to its amount_cents.
// splitExpense gives floor shares with leftover cents to the smallest ids
// (1000/3 = 334, 333, 333 cents) and the shares sum to the amount.
import { describe, it, expect } from 'vitest';
import { splitExpense } from '../../src/domain';

const people = [
  { person_id: 1, shares: 1 },
  { person_id: 2, shares: 1 },
  { person_id: 3, shares: 1 },
];

describe('splitExpense', () => {
  it('splits 1000 among 3 participants as 334, 333, 333', () => {
    const result = splitExpense(1000, people);
    expect(result.map((r) => r.owes_cents)).toEqual([334, 333, 333]);
  });

  it('shares sum to the amount 1000', () => {
    const result = splitExpense(1000, people);
    expect(result.reduce((a, r) => a + r.owes_cents, 0)).toBe(1000);
  });
});
