import { describe, expect, it } from 'vitest';
import { computeBalances, computeSettlement, splitExpense } from '../src/domain.js';
import { emptyState, type State } from '../src/types.js';

describe('splitExpense', () => {
  it('splits 1000 equally among three as 334, 333, 333', () => {
    const parts = splitExpense(1000, [
      { person_id: 1, shares: 1 },
      { person_id: 2, shares: 1 },
      { person_id: 3, shares: 1 },
    ]);
    expect(parts.map((p) => p.owes_cents)).toEqual([334, 333, 333]);
  });

  it('sorts participants by rising person_id and gives leftovers to smallest ids', () => {
    const parts = splitExpense(1001, [
      { person_id: 9, shares: 1 },
      { person_id: 4, shares: 1 },
      { person_id: 7, shares: 1 },
    ]);
    expect(parts).toEqual([
      { person_id: 4, shares: 1, owes_cents: 334 },
      { person_id: 7, shares: 1, owes_cents: 334 },
      { person_id: 9, shares: 1, owes_cents: 333 },
    ]);
  });

  it('splits by shares', () => {
    const parts = splitExpense(1000, [
      { person_id: 1, shares: 1 },
      { person_id: 2, shares: 2 },
      { person_id: 3, shares: 3 },
    ]);
    // floor: 166, 333, 500 = 999; leftover 1 to id 1
    expect(parts.map((p) => p.owes_cents)).toEqual([167, 333, 500]);
  });

  it('gives leftover by smallest id, not by largest remainder', () => {
    const parts = splitExpense(10, [
      { person_id: 1, shares: 1 },
      { person_id: 2, shares: 1 },
      { person_id: 3, shares: 4 },
    ]);
    // floor: 1, 1, 6 = 8; leftover 2 to ids 1 and 2
    expect(parts.map((p) => p.owes_cents)).toEqual([2, 2, 6]);
  });

  it('handles a single participant and large amounts exactly', () => {
    expect(splitExpense(1_000_000_000, [{ person_id: 5, shares: 1000 }])).toEqual([
      { person_id: 5, shares: 1000, owes_cents: 1_000_000_000 },
    ]);
    const parts = splitExpense(1_000_000_000, [
      { person_id: 1, shares: 999 },
      { person_id: 2, shares: 1000 },
      { person_id: 3, shares: 7 },
    ]);
    expect(parts.reduce((s, p) => s + p.owes_cents, 0)).toBe(1_000_000_000);
  });

  it('owes_cents always add up to amount_cents', () => {
    let seed = 42;
    const rand = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let i = 0; i < 500; i++) {
      const amount = 1 + rand(1_000_000_000);
      const count = 1 + rand(8);
      const parts = Array.from({ length: count }, (_, j) => ({
        person_id: j + 1,
        shares: 1 + rand(1000),
      }));
      const result = splitExpense(amount, parts);
      expect(result.reduce((s, p) => s + p.owes_cents, 0)).toBe(amount);
    }
  });

  it('does not mutate its input', () => {
    const input = [
      { person_id: 2, shares: 1 },
      { person_id: 1, shares: 1 },
    ];
    splitExpense(3, input);
    expect(input).toEqual([
      { person_id: 2, shares: 1 },
      { person_id: 1, shares: 1 },
    ]);
  });

  it('rejects empty participants and bad shares', () => {
    expect(() => splitExpense(100, [])).toThrow(RangeError);
    expect(() => splitExpense(100, [{ person_id: 1, shares: 0 }])).toThrow(RangeError);
    expect(() => splitExpense(1.5, [{ person_id: 1, shares: 1 }])).toThrow(RangeError);
  });
});

function sampleState(): State {
  const state = emptyState();
  state.people = [
    { id: 2, name: 'Bob' },
    { id: 1, name: 'Ann' },
    { id: 3, name: 'Cid' },
  ];
  state.expenses = [
    {
      id: 1,
      description: 'Dinner',
      paid_by: 1,
      amount_cents: 1000,
      participants: splitExpense(1000, [
        { person_id: 1, shares: 1 },
        { person_id: 2, shares: 1 },
        { person_id: 3, shares: 1 },
      ]),
    },
  ];
  state.payments = [{ id: 1, from: 2, to: 1, amount_cents: 100 }];
  return state;
}

describe('computeBalances', () => {
  it('returns zero balances for people without entries', () => {
    const state = emptyState();
    state.people = [{ id: 1, name: 'Ann' }];
    expect(computeBalances(state)).toEqual([{ person_id: 1, name: 'Ann', balance_cents: 0 }]);
  });

  it('computes paid - owed + payments made - payments received, by rising id', () => {
    const balances = computeBalances(sampleState());
    expect(balances).toEqual([
      { person_id: 1, name: 'Ann', balance_cents: 1000 - 334 - 100 },
      { person_id: 2, name: 'Bob', balance_cents: -333 + 100 },
      { person_id: 3, name: 'Cid', balance_cents: -333 },
    ]);
    expect(balances.reduce((s, b) => s + b.balance_cents, 0)).toBe(0);
  });

  it('counts a payer who is not a participant', () => {
    const state = emptyState();
    state.people = [
      { id: 1, name: 'Ann' },
      { id: 2, name: 'Bob' },
    ];
    state.expenses = [
      {
        id: 1,
        description: 'Gift',
        paid_by: 1,
        amount_cents: 500,
        participants: [{ person_id: 2, shares: 1, owes_cents: 500 }],
      },
    ];
    expect(computeBalances(state).map((b) => b.balance_cents)).toEqual([500, -500]);
  });
});

describe('computeSettlement', () => {
  it('returns [] when every balance is 0', () => {
    expect(computeSettlement([])).toEqual([]);
    expect(
      computeSettlement([
        { person_id: 1, balance_cents: 0 },
        { person_id: 2, balance_cents: 0 },
      ]),
    ).toEqual([]);
  });

  it('settles the sample state', () => {
    const transfers = computeSettlement(computeBalances(sampleState()));
    // balances: 1:566, 2:-233, 3:-333
    expect(transfers).toEqual([
      { from: 3, to: 1, amount_cents: 333 },
      { from: 2, to: 1, amount_cents: 233 },
    ]);
  });

  it('lowest pays highest the smaller amount, in step order', () => {
    const transfers = computeSettlement([
      { person_id: 1, balance_cents: -500 },
      { person_id: 2, balance_cents: 300 },
      { person_id: 3, balance_cents: 200 },
    ]);
    expect(transfers).toEqual([
      { from: 1, to: 2, amount_cents: 300 },
      { from: 1, to: 3, amount_cents: 200 },
    ]);
  });

  it('breaks ties by smallest id', () => {
    const transfers = computeSettlement([
      { person_id: 4, balance_cents: 100 },
      { person_id: 3, balance_cents: -100 },
      { person_id: 2, balance_cents: 100 },
      { person_id: 1, balance_cents: -100 },
    ]);
    expect(transfers).toEqual([
      { from: 1, to: 2, amount_cents: 100 },
      { from: 3, to: 4, amount_cents: 100 },
    ]);
  });

  it('re-evaluates lowest and highest after each step', () => {
    const transfers = computeSettlement([
      { person_id: 1, balance_cents: -700 },
      { person_id: 2, balance_cents: -400 },
      { person_id: 3, balance_cents: 600 },
      { person_id: 4, balance_cents: 500 },
    ]);
    // step1: 1(-700) -> 3(600) 600; now 1:-100, 2:-400, 4:500
    // step2: 2(-400) -> 4(500) 400; now 1:-100, 4:100
    // step3: 1 -> 4 100
    expect(transfers).toEqual([
      { from: 1, to: 3, amount_cents: 600 },
      { from: 2, to: 4, amount_cents: 400 },
      { from: 1, to: 4, amount_cents: 100 },
    ]);
  });

  it('does not mutate its input and rejects unbalanced input', () => {
    const input = [
      { person_id: 1, balance_cents: -5 },
      { person_id: 2, balance_cents: 5 },
    ];
    computeSettlement(input);
    expect(input[0].balance_cents).toBe(-5);
    expect(() => computeSettlement([{ person_id: 1, balance_cents: 5 }])).toThrow(RangeError);
  });
});
