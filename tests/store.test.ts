import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DataFileError, parseState, readStateFile, Store, writeStateFile } from '../src/store.js';
import { emptyState, HttpError, type State } from '../src/types.js';

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'splitpot-store-'));
  file = path.join(dir, 'splitpot.json');
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

async function readFileState(): Promise<State> {
  return JSON.parse(await fs.readFile(file, 'utf8')) as State;
}

async function expectHttpError(promise: Promise<unknown>, status: number): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(HttpError);
  await promise.catch((err: HttpError) => {
    expect(err.status).toBe(status);
    expect(err.detail.length).toBeGreaterThan(0);
  });
}

function validState(): State {
  return {
    people: [
      { id: 1, name: 'Ann' },
      { id: 3, name: 'Bob' },
    ],
    expenses: [
      {
        id: 2,
        description: 'Pizza',
        paid_by: 1,
        amount_cents: 1001,
        participants: [
          { person_id: 1, shares: 1, owes_cents: 501 },
          { person_id: 3, shares: 1, owes_cents: 500 },
        ],
      },
    ],
    payments: [{ id: 1, from: 3, to: 1, amount_cents: 200 }],
    next_ids: { person: 4, expense: 3, payment: 2 },
  };
}

describe('Store.open', () => {
  it('creates the file with an empty state when missing', async () => {
    const store = await Store.open(file);
    expect(store.snapshot()).toEqual(emptyState());
    expect(await readFileState()).toEqual(emptyState());
  });

  it('loads an existing valid file', async () => {
    await fs.writeFile(file, JSON.stringify(validState()));
    const store = await Store.open(file);
    expect(store.snapshot()).toEqual(validState());
  });

  it.each([
    ['broken JSON', '{"people": ['],
    ['an array', '[1, 2, 3]'],
    ['an empty file', ''],
    ['null', 'null'],
    ['an object missing keys', '{"people": []}'],
  ])('rejects %s and leaves the file unchanged', async (_label, content) => {
    await fs.writeFile(file, content);
    await expect(Store.open(file)).rejects.toBeInstanceOf(DataFileError);
    expect(await fs.readFile(file, 'utf8')).toBe(content);
    expect(await fs.readdir(dir)).toEqual(['splitpot.json']);
  });
});

describe('parseState', () => {
  it('accepts what Splitpot writes', () => {
    expect(parseState(validState())).toEqual(validState());
    expect(parseState(emptyState())).toEqual(emptyState());
  });

  const broken: [string, (s: State) => void][] = [
    ['next person id not larger than ids', (s) => (s.next_ids.person = 3)],
    ['next expense id not larger than ids', (s) => (s.next_ids.expense = 2)],
    ['next payment id not larger than ids', (s) => (s.next_ids.payment = 1)],
    ['duplicate person id', (s) => (s.people[1].id = 1)],
    ['duplicate name ignoring case', (s) => (s.people[1].name = 'ann')],
    ['untrimmed name', (s) => (s.people[0].name = ' Ann')],
    ['empty name', (s) => (s.people[0].name = '')],
    ['unknown payer', (s) => (s.expenses[0].paid_by = 9)],
    ['unknown participant', (s) => (s.expenses[0].participants[1].person_id = 9)],
    ['wrong split', (s) => (s.expenses[0].participants[0].owes_cents = 500)],
    ['participants not sorted', (s) => s.expenses[0].participants.reverse()],
    ['no participants', (s) => (s.expenses[0].participants = [])],
    ['amount not integer', (s) => (s.payments[0].amount_cents = 1.5)],
    ['amount zero', (s) => (s.payments[0].amount_cents = 0)],
    ['payment to self', (s) => (s.payments[0].to = 3)],
    ['payment unknown person', (s) => (s.payments[0].from = 7)],
    ['shares too large', (s) => (s.expenses[0].participants[0].shares = 1001)],
  ];
  it.each(broken)('rejects %s', (_label, mutate) => {
    const state = validState();
    mutate(state);
    expect(() => parseState(state)).toThrow(DataFileError);
  });
});

describe('writeStateFile / readStateFile', () => {
  it('round-trips and leaves no temporary files', async () => {
    await writeStateFile(file, validState());
    expect(await readStateFile(file)).toEqual(validState());
    expect(await fs.readdir(dir)).toEqual(['splitpot.json']);
  });

  it('returns null for a missing file', async () => {
    expect(await readStateFile(file)).toBeNull();
  });
});

describe('people', () => {
  it('adds people with increasing ids and trims names', async () => {
    const store = await Store.open(file);
    expect(await store.addPerson({ name: '  Ann ' })).toEqual({ id: 1, name: 'Ann' });
    expect(await store.addPerson({ name: 'Bob' })).toEqual({ id: 2, name: 'Bob' });
    expect(store.listPeople()).toEqual([
      { id: 1, name: 'Ann' },
      { id: 2, name: 'Bob' },
    ]);
    expect((await readFileState()).people).toHaveLength(2);
  });

  it('refuses a duplicate name ignoring case with 409 and stores nothing', async () => {
    const store = await Store.open(file);
    await store.addPerson({ name: 'Ann' });
    const before = await fs.readFile(file, 'utf8');
    await expectHttpError(store.addPerson({ name: 'aNN' }), 409);
    expect(store.listPeople()).toHaveLength(1);
    expect(await fs.readFile(file, 'utf8')).toBe(before);
    expect(store.snapshot().next_ids.person).toBe(2);
  });

  it('deletes a person and never reuses the id, also after a restart', async () => {
    let store = await Store.open(file);
    await store.addPerson({ name: 'Ann' });
    await store.addPerson({ name: 'Bob' });
    await store.deletePerson(2);
    store = await Store.open(file);
    expect(store.listPeople()).toEqual([{ id: 1, name: 'Ann' }]);
    expect(await store.addPerson({ name: 'Cy' })).toEqual({ id: 3, name: 'Cy' });
  });

  it('returns 404 for an unknown person', async () => {
    const store = await Store.open(file);
    await expectHttpError(store.deletePerson(5), 404);
  });

  it('refuses to delete a payer, participant or payment party with 409', async () => {
    const store = await Store.open(file);
    for (const name of ['A', 'B', 'C', 'D', 'E']) await store.addPerson({ name });
    await store.addExpense({
      description: 'x',
      paid_by: 1,
      amount_cents: 100,
      participants: [{ person_id: 2, shares: 1 }],
    });
    await store.addPayment({ from: 3, to: 4, amount_cents: 50 });
    for (const id of [1, 2, 3, 4]) await expectHttpError(store.deletePerson(id), 409);
    await store.deletePerson(5);
    expect(store.listPeople().map((p) => p.id)).toEqual([1, 2, 3, 4]);
  });
});

describe('expenses', () => {
  it('splits and stores an expense', async () => {
    const store = await Store.open(file);
    for (const name of ['A', 'B', 'C']) await store.addPerson({ name });
    const expense = await store.addExpense({
      description: ' Dinner ',
      paid_by: 1,
      amount_cents: 1000,
      participants: [
        { person_id: 3, shares: 1 },
        { person_id: 1, shares: 1 },
        { person_id: 2, shares: 1 },
      ],
    });
    expect(expense).toEqual({
      id: 1,
      description: 'Dinner',
      paid_by: 1,
      amount_cents: 1000,
      participants: [
        { person_id: 1, shares: 1, owes_cents: 334 },
        { person_id: 2, shares: 1, owes_cents: 333 },
        { person_id: 3, shares: 1, owes_cents: 333 },
      ],
    });
    expect((await readFileState()).expenses).toEqual([expense]);
    expect(store.balances().map((b) => b.balance_cents)).toEqual([666, -333, -333]);
    expect(store.settlement()).toEqual([
      { from: 2, to: 1, amount_cents: 333 },
      { from: 3, to: 1, amount_cents: 333 },
    ]);
  });

  it('refuses unknown or duplicated people with 422 and stores nothing', async () => {
    const store = await Store.open(file);
    await store.addPerson({ name: 'A' });
    const before = await fs.readFile(file, 'utf8');
    const base = { description: 'x', amount_cents: 100 };
    await expectHttpError(
      store.addExpense({ ...base, paid_by: 9, participants: [{ person_id: 1, shares: 1 }] }),
      422,
    );
    await expectHttpError(
      store.addExpense({ ...base, paid_by: 1, participants: [{ person_id: 9, shares: 1 }] }),
      422,
    );
    await expectHttpError(
      store.addExpense({
        ...base,
        paid_by: 1,
        participants: [
          { person_id: 1, shares: 1 },
          { person_id: 1, shares: 2 },
        ],
      }),
      422,
    );
    expect(store.listExpenses()).toEqual([]);
    expect(store.snapshot().next_ids.expense).toBe(1);
    expect(await fs.readFile(file, 'utf8')).toBe(before);
  });

  it('deletes expenses and answers 404 for unknown ones', async () => {
    const store = await Store.open(file);
    await store.addPerson({ name: 'A' });
    await store.addExpense({
      description: 'x',
      paid_by: 1,
      amount_cents: 100,
      participants: [{ person_id: 1, shares: 1 }],
    });
    await store.deleteExpense(1);
    await expectHttpError(store.deleteExpense(1), 404);
    expect(store.listExpenses()).toEqual([]);
    expect((await readFileState()).next_ids.expense).toBe(2);
  });
});

describe('payments', () => {
  it('adds, lists and deletes payments', async () => {
    const store = await Store.open(file);
    await store.addPerson({ name: 'A' });
    await store.addPerson({ name: 'B' });
    const payment = await store.addPayment({ from: 1, to: 2, amount_cents: 500 });
    expect(payment).toEqual({ id: 1, from: 1, to: 2, amount_cents: 500 });
    expect(store.listPayments()).toEqual([payment]);
    expect(store.balances().map((b) => b.balance_cents)).toEqual([500, -500]);
    await store.deletePayment(1);
    await expectHttpError(store.deletePayment(1), 404);
    expect((await readFileState()).payments).toEqual([]);
  });

  it('refuses unknown people or a payment to oneself with 422', async () => {
    const store = await Store.open(file);
    await store.addPerson({ name: 'A' });
    await expectHttpError(store.addPayment({ from: 1, to: 1, amount_cents: 5 }), 422);
    await expectHttpError(store.addPayment({ from: 1, to: 2, amount_cents: 5 }), 422);
    await expectHttpError(store.addPayment({ from: 2, to: 1, amount_cents: 5 }), 422);
    expect(store.listPayments()).toEqual([]);
  });
});

describe('concurrency and isolation', () => {
  it('keeps all changes that arrive at the same time', async () => {
    const store = await Store.open(file);
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) => store.addPerson({ name: `P${i}` })),
    );
    expect(new Set(results.map((p) => p.id)).size).toBe(30);
    expect((await readFileState()).people).toHaveLength(30);
    const reopened = await Store.open(file);
    expect(reopened.listPeople()).toHaveLength(30);
  });

  it('continues after a refused change in the queue', async () => {
    const store = await Store.open(file);
    const outcomes = await Promise.allSettled([
      store.addPerson({ name: 'A' }),
      store.addPerson({ name: 'a' }),
      store.addPerson({ name: 'B' }),
    ]);
    expect(outcomes.map((o) => o.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    expect(store.listPeople().map((p) => p.name)).toEqual(['A', 'B']);
  });

  it('keeps the old state when the write fails', async () => {
    const store = await Store.open(file);
    await store.addPerson({ name: 'A' });
    await fs.rm(dir, { recursive: true, force: true });
    await expect(store.addPerson({ name: 'B' })).rejects.toThrow();
    expect(store.listPeople()).toEqual([{ id: 1, name: 'A' }]);
    expect(store.snapshot().next_ids.person).toBe(2);
  });

  it('returns copies that cannot change the stored state', async () => {
    const store = await Store.open(file);
    const person = await store.addPerson({ name: 'A' });
    person.name = 'Z';
    store.listPeople()[0].name = 'Y';
    expect(store.listPeople()).toEqual([{ id: 1, name: 'A' }]);
  });
});
