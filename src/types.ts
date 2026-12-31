export interface Person {
  id: number;
  name: string;
}

export interface Participant {
  person_id: number;
  shares: number;
  owes_cents: number;
}

export interface Expense {
  id: number;
  description: string;
  paid_by: number;
  amount_cents: number;
  participants: Participant[];
}

export interface Payment {
  id: number;
  from: number;
  to: number;
  amount_cents: number;
}

export interface State {
  people: Person[];
  expenses: Expense[];
  payments: Payment[];
  next_ids: { person: number; expense: number; payment: number };
}

export interface Balance {
  person_id: number;
  name: string;
  balance_cents: number;
}

export interface Transfer {
  from: number;
  to: number;
  amount_cents: number;
}

export function emptyState(): State {
  return {
    people: [],
    expenses: [],
    payments: [],
    next_ids: { person: 1, expense: 1, payment: 1 },
  };
}

export class HttpError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = 'HttpError';
    this.status = status;
    this.detail = detail;
  }
}
