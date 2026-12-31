import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { computeBalances, computeSettlement, splitExpense } from './domain.js';
import {
  emptyState,
  HttpError,
  type Balance,
  type Expense,
  type Participant,
  type Payment,
  type Person,
  type State,
  type Transfer,
} from './types.js';
import {
  MAX_AMOUNT_CENTS,
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
  MAX_SHARES,
  MIN_AMOUNT_CENTS,
  MIN_SHARES,
  isPlainObject,
  type ExpenseInput,
  type PaymentInput,
  type PersonInput,
} from './validate.js';

/** Thrown when the data file exists but is not a file Splitpot writes. */
export class DataFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DataFileError';
  }
}

function bad(detail: string): DataFileError {
  return new DataFileError(`invalid data file: ${detail}`);
}

function checkInt(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw bad(`${field} must be an integer from ${min} to ${max}`);
  }
  return value;
}

function checkId(value: unknown, field: string): number {
  return checkInt(value, field, 1, Number.MAX_SAFE_INTEGER);
}

function checkText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string') throw bad(`${field} must be a string`);
  const length = Array.from(value).length;
  if (value !== value.trim() || length < 1 || length > maxLength) {
    throw bad(`${field} must be a trimmed string of 1 to ${maxLength} characters`);
  }
  return value;
}

function checkObject(value: unknown, field: string): Record<string, unknown> {
  if (!isPlainObject(value)) throw bad(`${field} must be an object`);
  return value;
}

function checkArray(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) throw bad(`${field} must be a list`);
  return value;
}

function checkRisingIds(ids: number[], field: string): void {
  for (let i = 1; i < ids.length; i++) {
    if (ids[i] <= ids[i - 1]) throw bad(`${field} must be listed by rising, unique id`);
  }
}

/**
 * Checks that a parsed JSON value is a state as Splitpot writes it and returns
 * a clean copy. Throws DataFileError otherwise.
 */
export function parseState(raw: unknown): State {
  const obj = checkObject(raw, 'top level');

  const people: Person[] = checkArray(obj.people, 'people').map((value, i) => {
    const p = checkObject(value, `people[${i}]`);
    return { id: checkId(p.id, `people[${i}].id`), name: checkText(p.name, `people[${i}].name`, MAX_NAME_LENGTH) };
  });
  checkRisingIds(people.map((p) => p.id), 'people');
  const names = new Set<string>();
  for (const p of people) {
    const key = p.name.toLowerCase();
    if (names.has(key)) throw bad(`name ${JSON.stringify(p.name)} is used twice`);
    names.add(key);
  }
  const personIds = new Set(people.map((p) => p.id));
  const checkPerson = (value: unknown, field: string): number => {
    const id = checkId(value, field);
    if (!personIds.has(id)) throw bad(`${field} refers to unknown person ${id}`);
    return id;
  };

  const expenses: Expense[] = checkArray(obj.expenses, 'expenses').map((value, i) => {
    const e = checkObject(value, `expenses[${i}]`);
    const field = `expenses[${i}]`;
    const amount_cents = checkInt(e.amount_cents, `${field}.amount_cents`, MIN_AMOUNT_CENTS, MAX_AMOUNT_CENTS);
    const rawParts = checkArray(e.participants, `${field}.participants`);
    if (rawParts.length === 0) throw bad(`${field}.participants must not be empty`);
    const participants: Participant[] = rawParts.map((pv, j) => {
      const pf = `${field}.participants[${j}]`;
      const p = checkObject(pv, pf);
      return {
        person_id: checkPerson(p.person_id, `${pf}.person_id`),
        shares: checkInt(p.shares, `${pf}.shares`, MIN_SHARES, MAX_SHARES),
        owes_cents: checkInt(p.owes_cents, `${pf}.owes_cents`, 0, MAX_AMOUNT_CENTS),
      };
    });
    checkRisingIds(participants.map((p) => p.person_id), `${field}.participants`);
    const expected = splitExpense(amount_cents, participants);
    if (expected.some((p, j) => p.owes_cents !== participants[j].owes_cents)) {
      throw bad(`${field}.participants owes_cents do not match the split`);
    }
    return {
      id: checkId(e.id, `${field}.id`),
      description: checkText(e.description, `${field}.description`, MAX_DESCRIPTION_LENGTH),
      paid_by: checkPerson(e.paid_by, `${field}.paid_by`),
      amount_cents,
      participants,
    };
  });
  checkRisingIds(expenses.map((e) => e.id), 'expenses');

  const payments: Payment[] = checkArray(obj.payments, 'payments').map((value, i) => {
    const field = `payments[${i}]`;
    const p = checkObject(value, field);
    const payment = {
      id: checkId(p.id, `${field}.id`),
      from: checkPerson(p.from, `${field}.from`),
      to: checkPerson(p.to, `${field}.to`),
      amount_cents: checkInt(p.amount_cents, `${field}.amount_cents`, MIN_AMOUNT_CENTS, MAX_AMOUNT_CENTS),
    };
    if (payment.from === payment.to) throw bad(`${field} from and to must differ`);
    return payment;
  });
  checkRisingIds(payments.map((p) => p.id), 'payments');

  const n = checkObject(obj.next_ids, 'next_ids');
  const next_ids = {
    person: checkId(n.person, 'next_ids.person'),
    expense: checkId(n.expense, 'next_ids.expense'),
    payment: checkId(n.payment, 'next_ids.payment'),
  };
  const maxId = (items: { id: number }[]): number => items.reduce((m, x) => Math.max(m, x.id), 0);
  if (next_ids.person <= maxId(people)) throw bad('next_ids.person must be larger than every person id');
  if (next_ids.expense <= maxId(expenses)) throw bad('next_ids.expense must be larger than every expense id');
  if (next_ids.payment <= maxId(payments)) throw bad('next_ids.payment must be larger than every payment id');

  return { people, expenses, payments, next_ids };
}

/**
 * Reads the data file. Returns null when it does not exist. Throws
 * DataFileError when it exists but is not a valid Splitpot file; the file is
 * never modified here.
 */
export async function readStateFile(file: string): Promise<State | null> {
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw bad('not valid JSON');
  }
  return parseState(raw);
}

/**
 * Writes the state atomically: a temporary file in the same directory is
 * written and synced, then renamed over the target, then the directory is
 * synced so the rename itself is durable.
 */
export async function writeStateFile(file: string, state: State): Promise<void> {
  const dir = path.dirname(path.resolve(file));
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  const data = `${JSON.stringify(state, null, 2)}\n`;
  const handle = await fs.open(tmp, 'wx');
  try {
    try {
      await handle.writeFile(data, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
  await syncDir(dir);
}

async function syncDir(dir: string): Promise<void> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(dir, 'r');
    await handle.sync();
  } catch {
    // Some platforms do not allow syncing a directory; the rename is still atomic.
  } finally {
    await handle?.close();
  }
}

function notFound(kind: string, id: number): HttpError {
  return new HttpError(404, `${kind} ${id} not found`);
}

/**
 * Holds the group's state in memory and persists every change to the data file
 * before the change is visible or acknowledged. Changes run one at a time, so
 * concurrent requests are all kept. A refused or failed change stores nothing.
 */
export class Store {
  readonly file: string;
  private state: State;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(file: string, state: State) {
    this.file = file;
    this.state = state;
  }

  /**
   * Opens the data file, creating it when missing. Throws DataFileError when
   * it exists but is invalid, leaving it unchanged.
   */
  static async open(file: string): Promise<Store> {
    const existing = await readStateFile(file);
    if (existing !== null) return new Store(file, existing);
    const state = emptyState();
    await writeStateFile(file, state);
    return new Store(file, state);
  }

  listPeople(): Person[] {
    return structuredClone(this.state.people);
  }

  listExpenses(): Expense[] {
    return structuredClone(this.state.expenses);
  }

  listPayments(): Payment[] {
    return structuredClone(this.state.payments);
  }

  balances(): Balance[] {
    return computeBalances(this.state);
  }

  settlement(): Transfer[] {
    return computeSettlement(this.balances());
  }

  /** Returns a deep copy of the current state. */
  snapshot(): State {
    return structuredClone(this.state);
  }

  addPerson(input: PersonInput): Promise<Person> {
    return this.mutate((draft) => {
      const name = input.name.trim();
      const key = name.toLowerCase();
      if (draft.people.some((p) => p.name.toLowerCase() === key)) {
        throw new HttpError(409, `a person named ${JSON.stringify(name)} already exists`);
      }
      const person: Person = { id: draft.next_ids.person++, name };
      draft.people.push(person);
      return person;
    });
  }

  deletePerson(id: number): Promise<void> {
    return this.mutate((draft) => {
      const index = draft.people.findIndex((p) => p.id === id);
      if (index === -1) throw notFound('person', id);
      const inExpense = draft.expenses.some(
        (e) => e.paid_by === id || e.participants.some((p) => p.person_id === id),
      );
      const inPayment = draft.payments.some((p) => p.from === id || p.to === id);
      if (inExpense || inPayment) {
        throw new HttpError(409, `person ${id} is part of an expense or payment and cannot be deleted`);
      }
      draft.people.splice(index, 1);
    });
  }

  addExpense(input: ExpenseInput): Promise<Expense> {
    return this.mutate((draft) => {
      const known = new Set(draft.people.map((p) => p.id));
      if (!known.has(input.paid_by)) {
        throw new HttpError(422, `paid_by refers to unknown person ${input.paid_by}`);
      }
      const seen = new Set<number>();
      for (const p of input.participants) {
        if (!known.has(p.person_id)) {
          throw new HttpError(422, `participant refers to unknown person ${p.person_id}`);
        }
        if (seen.has(p.person_id)) {
          throw new HttpError(422, `person ${p.person_id} is listed twice in participants`);
        }
        seen.add(p.person_id);
      }
      const expense: Expense = {
        id: draft.next_ids.expense++,
        description: input.description.trim(),
        paid_by: input.paid_by,
        amount_cents: input.amount_cents,
        participants: splitExpense(input.amount_cents, input.participants),
      };
      draft.expenses.push(expense);
      return expense;
    });
  }

  deleteExpense(id: number): Promise<void> {
    return this.mutate((draft) => {
      const index = draft.expenses.findIndex((e) => e.id === id);
      if (index === -1) throw notFound('expense', id);
      draft.expenses.splice(index, 1);
    });
  }

  addPayment(input: PaymentInput): Promise<Payment> {
    return this.mutate((draft) => {
      const known = new Set(draft.people.map((p) => p.id));
      if (input.from === input.to) {
        throw new HttpError(422, 'from and to must be two different people');
      }
      if (!known.has(input.from)) throw new HttpError(422, `from refers to unknown person ${input.from}`);
      if (!known.has(input.to)) throw new HttpError(422, `to refers to unknown person ${input.to}`);
      const payment: Payment = {
        id: draft.next_ids.payment++,
        from: input.from,
        to: input.to,
        amount_cents: input.amount_cents,
      };
      draft.payments.push(payment);
      return payment;
    });
  }

  deletePayment(id: number): Promise<void> {
    return this.mutate((draft) => {
      const index = draft.payments.findIndex((p) => p.id === id);
      if (index === -1) throw notFound('payment', id);
      draft.payments.splice(index, 1);
    });
  }

  /**
   * Runs a change on a copy of the state, writes the copy to disk and only
   * then makes it the current state. Changes are serialized.
   */
  private mutate<T>(change: (draft: State) => T): Promise<T> {
    const run = async (): Promise<T> => {
      const draft = structuredClone(this.state);
      const result = change(draft);
      await writeStateFile(this.file, draft);
      this.state = draft;
      return structuredClone(result);
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
