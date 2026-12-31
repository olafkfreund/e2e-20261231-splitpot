import type { Balance, Participant, State, Transfer } from './types.js';

export interface ShareInput {
  person_id: number;
  shares: number;
}

/**
 * Splits an amount by shares. Each participant owes
 * floor(amount_cents * shares / total_shares); the cents left over go one each
 * to the participants with the smallest person ids. The result is sorted by
 * rising person_id and its owes_cents add up to amount_cents.
 */
export function splitExpense(amount_cents: number, participants: ShareInput[]): Participant[] {
  if (!Number.isSafeInteger(amount_cents) || amount_cents < 0) {
    throw new RangeError('amount_cents must be a non-negative integer');
  }
  if (participants.length === 0) {
    throw new RangeError('participants must not be empty');
  }
  for (const p of participants) {
    if (!Number.isSafeInteger(p.shares) || p.shares < 1) {
      throw new RangeError('shares must be a positive integer');
    }
  }

  const sorted = [...participants].sort((a, b) => a.person_id - b.person_id);
  const total = BigInt(sorted.reduce((sum, p) => sum + p.shares, 0));
  const amount = BigInt(amount_cents);

  const result: Participant[] = sorted.map((p) => ({
    person_id: p.person_id,
    shares: p.shares,
    owes_cents: Number((amount * BigInt(p.shares)) / total),
  }));

  let leftover = amount_cents - result.reduce((sum, p) => sum + p.owes_cents, 0);
  for (let i = 0; leftover > 0; i++, leftover--) {
    result[i].owes_cents += 1;
  }
  return result;
}

/**
 * Balance per person: paid in expenses - owed in expenses + payments made -
 * payments received. Returned by rising person_id; all balances add up to 0.
 */
export function computeBalances(state: Pick<State, 'people' | 'expenses' | 'payments'>): Balance[] {
  const totals = new Map<number, number>();
  for (const person of state.people) totals.set(person.id, 0);
  const add = (id: number, delta: number): void => {
    totals.set(id, (totals.get(id) ?? 0) + delta);
  };

  for (const expense of state.expenses) {
    add(expense.paid_by, expense.amount_cents);
    for (const p of expense.participants) add(p.person_id, -p.owes_cents);
  }
  for (const payment of state.payments) {
    add(payment.from, payment.amount_cents);
    add(payment.to, -payment.amount_cents);
  }

  return [...state.people]
    .sort((a, b) => a.id - b.id)
    .map((person) => ({
      person_id: person.id,
      name: person.name,
      balance_cents: totals.get(person.id) ?? 0,
    }));
}

/**
 * While a balance is not 0, the person with the lowest balance pays the person
 * with the highest balance the smaller of the two amounts. Ties go to the
 * smallest id. Transfers are listed in the order the steps happen.
 */
export function computeSettlement(
  balances: Pick<Balance, 'person_id' | 'balance_cents'>[],
): Transfer[] {
  const sum = balances.reduce((s, b) => s + b.balance_cents, 0);
  if (sum !== 0) {
    throw new RangeError('balances must add up to 0');
  }

  const open = balances
    .map((b) => ({ id: b.person_id, balance: b.balance_cents }))
    .sort((a, b) => a.id - b.id);
  const transfers: Transfer[] = [];

  for (;;) {
    let low: { id: number; balance: number } | undefined;
    let high: { id: number; balance: number } | undefined;
    for (const entry of open) {
      if (entry.balance < 0 && (low === undefined || entry.balance < low.balance)) low = entry;
      if (entry.balance > 0 && (high === undefined || entry.balance > high.balance)) high = entry;
    }
    if (low === undefined || high === undefined) break;

    const amount = Math.min(-low.balance, high.balance);
    transfers.push({ from: low.id, to: high.id, amount_cents: amount });
    low.balance += amount;
    high.balance -= amount;
  }
  return transfers;
}
