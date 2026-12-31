import { describe, expect, it } from 'vitest';
import { HttpError } from '../src/types.js';
import {
  parseId,
  validateExpenseInput,
  validatePaymentInput,
  validatePersonInput,
} from '../src/validate.js';

function expect422(fn: () => unknown): HttpError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(HttpError);
    const httpErr = err as HttpError;
    expect(httpErr.status).toBe(422);
    expect(typeof httpErr.detail).toBe('string');
    expect(httpErr.detail.length).toBeGreaterThan(0);
    return httpErr;
  }
  throw new Error('expected an HttpError(422)');
}

describe('validatePersonInput', () => {
  it('trims the name', () => {
    expect(validatePersonInput({ name: '  Alice  ' })).toEqual({ name: 'Alice' });
  });

  it('accepts 1 and 50 characters', () => {
    expect(validatePersonInput({ name: 'A' }).name).toBe('A');
    expect(validatePersonInput({ name: 'x'.repeat(50) }).name).toBe('x'.repeat(50));
    expect(validatePersonInput({ name: ` ${'x'.repeat(50)} ` }).name).toBe('x'.repeat(50));
  });

  it('rejects empty, blank and too long names', () => {
    expect422(() => validatePersonInput({ name: '' }));
    expect422(() => validatePersonInput({ name: '    ' }));
    expect422(() => validatePersonInput({ name: 'x'.repeat(51) }));
  });

  it('rejects missing or non-string names', () => {
    expect422(() => validatePersonInput({}));
    expect422(() => validatePersonInput({ name: 5 }));
    expect422(() => validatePersonInput({ name: null }));
    expect422(() => validatePersonInput({ name: ['Alice'] }));
  });

  it('rejects bodies that are not objects', () => {
    for (const body of [null, undefined, 'Alice', 3, [1, 2, 3], true]) {
      expect422(() => validatePersonInput(body));
    }
  });
});

describe('validateExpenseInput', () => {
  const valid = {
    description: ' Dinner ',
    paid_by: 1,
    amount_cents: 1000,
    participants: [
      { person_id: 3, shares: 2 },
      { person_id: 1 },
    ],
  };

  it('accepts a valid expense, trims, defaults shares to 1 and sorts participants', () => {
    expect(validateExpenseInput(valid)).toEqual({
      description: 'Dinner',
      paid_by: 1,
      amount_cents: 1000,
      participants: [
        { person_id: 1, shares: 1 },
        { person_id: 3, shares: 2 },
      ],
    });
  });

  it('checks the description length', () => {
    expect(validateExpenseInput({ ...valid, description: 'd'.repeat(100) }).description).toBe(
      'd'.repeat(100),
    );
    expect422(() => validateExpenseInput({ ...valid, description: 'd'.repeat(101) }));
    expect422(() => validateExpenseInput({ ...valid, description: '   ' }));
    expect422(() => validateExpenseInput({ ...valid, description: 7 }));
    const { description: _d, ...noDescription } = valid;
    expect422(() => validateExpenseInput(noDescription));
  });

  it('checks paid_by', () => {
    expect422(() => validateExpenseInput({ ...valid, paid_by: '1' }));
    expect422(() => validateExpenseInput({ ...valid, paid_by: 1.5 }));
    expect422(() => validateExpenseInput({ ...valid, paid_by: 0 }));
    expect422(() => validateExpenseInput({ ...valid, paid_by: null }));
    const { paid_by: _p, ...noPaidBy } = valid;
    expect422(() => validateExpenseInput(noPaidBy));
  });

  it('checks amount_cents bounds and type', () => {
    expect(validateExpenseInput({ ...valid, amount_cents: 1 }).amount_cents).toBe(1);
    expect(validateExpenseInput({ ...valid, amount_cents: 1_000_000_000 }).amount_cents).toBe(
      1_000_000_000,
    );
    for (const amount of [0, -5, 1_000_000_001, 10.5, '100', true, null]) {
      expect422(() => validateExpenseInput({ ...valid, amount_cents: amount }));
    }
    const { amount_cents: _a, ...noAmount } = valid;
    expect422(() => validateExpenseInput(noAmount));
  });

  it('checks participants is a non-empty list of objects', () => {
    expect422(() => validateExpenseInput({ ...valid, participants: [] }));
    expect422(() => validateExpenseInput({ ...valid, participants: {} }));
    expect422(() => validateExpenseInput({ ...valid, participants: [1, 2] }));
    expect422(() => validateExpenseInput({ ...valid, participants: [null] }));
    const { participants: _x, ...noParticipants } = valid;
    expect422(() => validateExpenseInput(noParticipants));
  });

  it('checks participant person_id and shares', () => {
    expect422(() => validateExpenseInput({ ...valid, participants: [{ shares: 1 }] }));
    expect422(() => validateExpenseInput({ ...valid, participants: [{ person_id: '1' }] }));
    expect422(() => validateExpenseInput({ ...valid, participants: [{ person_id: -1 }] }));
    for (const shares of [0, 1001, 1.5, '2', null]) {
      expect422(() => validateExpenseInput({ ...valid, participants: [{ person_id: 1, shares }] }));
    }
    expect(
      validateExpenseInput({ ...valid, participants: [{ person_id: 1, shares: 1000 }] })
        .participants,
    ).toEqual([{ person_id: 1, shares: 1000 }]);
  });

  it('rejects a person listed twice', () => {
    expect422(() =>
      validateExpenseInput({
        ...valid,
        participants: [{ person_id: 2 }, { person_id: 2, shares: 3 }],
      }),
    );
  });

  it('rejects bodies that are not objects', () => {
    for (const body of [null, 'x', 1, [valid]]) {
      expect422(() => validateExpenseInput(body));
    }
  });
});

describe('validatePaymentInput', () => {
  const valid = { from: 1, to: 2, amount_cents: 500 };

  it('accepts a valid payment', () => {
    expect(validatePaymentInput(valid)).toEqual(valid);
  });

  it('rejects the same person on both sides', () => {
    expect422(() => validatePaymentInput({ ...valid, to: 1 }));
  });

  it('rejects missing or wrong values', () => {
    expect422(() => validatePaymentInput({ to: 2, amount_cents: 500 }));
    expect422(() => validatePaymentInput({ from: 1, amount_cents: 500 }));
    expect422(() => validatePaymentInput({ from: 1, to: 2 }));
    expect422(() => validatePaymentInput({ ...valid, from: '1' }));
    expect422(() => validatePaymentInput({ ...valid, to: 2.5 }));
    expect422(() => validatePaymentInput({ ...valid, amount_cents: 0 }));
    expect422(() => validatePaymentInput({ ...valid, amount_cents: 1_000_000_001 }));
  });

  it('rejects bodies that are not objects', () => {
    for (const body of [null, [1, 2, 3], 'x']) {
      expect422(() => validatePaymentInput(body));
    }
  });
});

describe('parseId', () => {
  it('parses positive integers', () => {
    expect(parseId('1')).toBe(1);
    expect(parseId('42')).toBe(42);
    expect(parseId('007')).toBe(7);
  });

  it('returns null for anything that is not a positive integer', () => {
    for (const raw of ['', 'abc', '0', '-1', '1.5', '1e3', ' 1', '1 ', '0x10', '99999999999999999999']) {
      expect(parseId(raw)).toBeNull();
    }
    expect(parseId(undefined)).toBeNull();
    expect(parseId(5)).toBeNull();
  });
});
