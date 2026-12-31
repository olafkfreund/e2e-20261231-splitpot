// Criterion (AC#3): POST /api/expenses returns 201; unknown/duplicate person 422;
// refused request stores nothing.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { validateExpenseInput } from '../../src/validate';
import { createApp } from '../../src/app';
import { Store } from '../../src/store';
import { HttpError } from '../../src/types';

function statusOf(fn: () => unknown): number | undefined {
  try {
    fn();
  } catch (err) {
    return err instanceof HttpError ? err.status : undefined;
  }
  return undefined;
}

describe('validateExpenseInput (AC#3)', () => {
  it('accepts a valid expense and defaults shares', () => {
    const result = validateExpenseInput({
      description: 'Dinner',
      amount_cents: 3000,
      paid_by: 1,
      participants: [{ person_id: 2 }, { person_id: 1 }],
    });
    expect(result.participants).toEqual([
      { person_id: 1, shares: 1 },
      { person_id: 2, shares: 1 },
    ]);
  });

  it('refuses an empty description with 422', () => {
    expect(
      statusOf(() =>
        validateExpenseInput({ description: '', amount_cents: 3000, paid_by: 1, participants: [{ person_id: 1 }] }),
      ),
    ).toBe(422);
  });

  it('refuses duplicate participants with 422', () => {
    expect(
      statusOf(() =>
        validateExpenseInput({
          description: 'Dinner',
          amount_cents: 3000,
          paid_by: 1,
          participants: [{ person_id: 2 }, { person_id: 2 }],
        }),
      ),
    ).toBe(422);
  });

  it('refuses empty participants with 422', () => {
    expect(
      statusOf(() => validateExpenseInput({ description: 'Dinner', amount_cents: 3000, paid_by: 1, participants: [] })),
    ).toBe(422);
  });
});

describe('POST /api/expenses (AC#3)', () => {
  let dir: string;
  let server: Server;
  let base: string;
  let store: Store;
  let aId: number;
  let bId: number;

  async function post(url: string, body: unknown): Promise<Response> {
    return fetch(`${base}${url}`, { method: 'POST', body: JSON.stringify(body) });
  }

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tf-ac3-'));
    store = await Store.open(path.join(dir, 'data.json'));
    aId = (await store.addPerson({ name: 'Ann' })).id;
    bId = (await store.addPerson({ name: 'Bob' })).id;
    server = createApp(store).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('returns 201 and lists the expense by id', async () => {
    const res = await post('/api/expenses', {
      description: 'Dinner',
      amount_cents: 3000,
      paid_by: aId,
      participants: [{ person_id: aId }, { person_id: bId }],
    });
    expect(res.status).toBe(201);
    const created = (await res.json()) as { id: number };
    const list = (await (await fetch(`${base}/api/expenses`)).json()) as { id: number }[];
    expect(list.map((e) => e.id)).toEqual([created.id]);
  });

  it('refuses an unknown payer with 422 and stores nothing', async () => {
    const res = await post('/api/expenses', {
      description: 'Dinner',
      amount_cents: 3000,
      paid_by: 99,
      participants: [{ person_id: aId }],
    });
    expect(res.status).toBe(422);
    expect(store.listExpenses()).toEqual([]);
  });

  it('refuses an unknown participant with 422 and stores nothing', async () => {
    const res = await post('/api/expenses', {
      description: 'Dinner',
      amount_cents: 3000,
      paid_by: aId,
      participants: [{ person_id: aId }, { person_id: 99 }],
    });
    expect(res.status).toBe(422);
    expect(store.listExpenses()).toEqual([]);
  });

  it('refuses a duplicate participant with 422 and stores nothing', async () => {
    const res = await post('/api/expenses', {
      description: 'Dinner',
      amount_cents: 3000,
      paid_by: aId,
      participants: [{ person_id: bId }, { person_id: bId }],
    });
    expect(res.status).toBe(422);
    expect(store.listExpenses()).toEqual([]);
  });
});
