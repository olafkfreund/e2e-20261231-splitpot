import { promises as fs } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { Store } from '../src/store.js';
import type { State } from '../src/types.js';

let dir: string;
let file: string;
let publicDir: string;
let server: Server;
let base: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'splitpot-api-'));
  file = path.join(dir, 'splitpot.json');
  publicDir = path.join(dir, 'public');
  await fs.mkdir(publicDir);
  await fs.writeFile(
    path.join(publicDir, 'index.html'),
    '<!doctype html><html><head><title>Splitpot</title><script src="/app.js" defer></script></head><body></body></html>',
  );
  await fs.writeFile(path.join(publicDir, 'app.js'), '"use strict";\n');
  const store = await Store.open(file);
  const app = createApp(store, { publicDir });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(dir, { recursive: true, force: true });
});

interface Reply {
  status: number;
  body: unknown;
  text: string;
  headers: Headers;
}

async function call(method: string, url: string, body?: unknown, raw?: string): Promise<Reply> {
  const init: RequestInit = { method, headers: {} };
  if (raw !== undefined) {
    init.body = raw;
    init.headers = { 'Content-Type': 'application/json' };
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'Content-Type': 'application/json' };
  }
  const res = await fetch(base + url, init);
  const text = await res.text();
  let parsed: unknown = undefined;
  if (text !== '' && (res.headers.get('content-type') ?? '').includes('application/json')) {
    parsed = JSON.parse(text);
  }
  return { status: res.status, body: parsed, text, headers: res.headers };
}

const get = (url: string) => call('GET', url);
const post = (url: string, body: unknown) => call('POST', url, body);
const del = (url: string) => call('DELETE', url);

function expectError(reply: Reply, status: number): void {
  expect(reply.status).toBe(status);
  const detail = (reply.body as { detail?: unknown } | undefined)?.detail;
  expect(typeof detail).toBe('string');
  expect((detail as string).length).toBeGreaterThan(0);
}

async function readFileState(): Promise<State> {
  return JSON.parse(await fs.readFile(file, 'utf8')) as State;
}

async function addPeople(...names: string[]): Promise<number[]> {
  const ids: number[] = [];
  for (const name of names) {
    const r = await post('/api/people', { name });
    expect(r.status).toBe(201);
    ids.push((r.body as { id: number }).id);
  }
  return ids;
}

describe('health and page', () => {
  it('GET /health returns ok (AC1)', async () => {
    const r = await get('/health');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: 'ok' });
  });

  it('GET / serves the page with the exact CSP header (AC13)', async () => {
    const r = await get('/');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/text\/html/);
    expect(r.headers.get('content-security-policy')).toBe("default-src 'self'");
    expect(r.text).toContain('<title>Splitpot</title>');
  });

  it('serves static files', async () => {
    const r = await get('/app.js');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/javascript/);
  });

  it('unknown routes return 404 with JSON detail', async () => {
    expectError(await get('/api/nothing'), 404);
    expectError(await get('/nothing.html'), 404);
  });
});

describe('people (AC2)', () => {
  it('creates people with trimmed names and lists them by rising id', async () => {
    const r = await post('/api/people', { name: '  Ann  ' });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ id: 1, name: 'Ann' });
    await post('/api/people', { name: 'Bob' });
    const list = await get('/api/people');
    expect(list.status).toBe(200);
    expect(list.body).toEqual([
      { id: 1, name: 'Ann' },
      { id: 2, name: 'Bob' },
    ]);
  });

  it('accepts 50 characters and refuses empty or longer names', async () => {
    expect((await post('/api/people', { name: 'x'.repeat(50) })).status).toBe(201);
    expectError(await post('/api/people', { name: 'y'.repeat(51) }), 422);
    expectError(await post('/api/people', { name: '   ' }), 422);
    expectError(await post('/api/people', { name: '' }), 422);
    expectError(await post('/api/people', {}), 422);
    expectError(await post('/api/people', { name: 5 }), 422);
  });

  it('refuses a name that exists ignoring case with 409', async () => {
    await addPeople('Ann');
    expectError(await post('/api/people', { name: ' ANN ' }), 409);
    expect((await get('/api/people')).body).toHaveLength(1);
  });

  it('refuses bodies that are not JSON objects with 422', async () => {
    expectError(await call('POST', '/api/people', undefined, '{not json'), 422);
    expectError(await call('POST', '/api/people', undefined, '[1, 2, 3]'), 422);
    expectError(await call('POST', '/api/people', undefined, '"Ann"'), 422);
    expectError(await call('POST', '/api/people', undefined, 'null'), 422);
    expectError(await call('POST', '/api/people'), 422);
    const plain = await fetch(`${base}/api/people`, { method: 'POST', body: 'name=Ann' });
    expect(plain.status).toBe(422);
    expect(((await plain.json()) as { detail: string }).detail.length).toBeGreaterThan(0);
    expect((await get('/api/people')).body).toEqual([]);
  });
});

describe('expenses (AC3, AC4)', () => {
  it('creates an expense split by shares and lists expenses by rising id', async () => {
    const [ann, bob, cy] = await addPeople('Ann', 'Bob', 'Cy');
    const r = await post('/api/expenses', {
      description: '  Dinner ',
      paid_by: ann,
      amount_cents: 1000,
      participants: [{ person_id: cy }, { person_id: ann }, { person_id: bob }],
    });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({
      id: 1,
      description: 'Dinner',
      paid_by: ann,
      amount_cents: 1000,
      participants: [
        { person_id: ann, shares: 1, owes_cents: 334 },
        { person_id: bob, shares: 1, owes_cents: 333 },
        { person_id: cy, shares: 1, owes_cents: 333 },
      ],
    });

    const r2 = await post('/api/expenses', {
      description: 'Rent',
      paid_by: bob,
      amount_cents: 1001,
      participants: [
        { person_id: bob, shares: 2 },
        { person_id: cy, shares: 1 },
      ],
    });
    expect(r2.status).toBe(201);
    const parts = (r2.body as { participants: { owes_cents: number }[] }).participants;
    expect(parts.map((p) => p.owes_cents)).toEqual([668, 333]);
    expect(parts.reduce((s, p) => s + p.owes_cents, 0)).toBe(1001);

    const list = await get('/api/expenses');
    expect((list.body as { id: number }[]).map((e) => e.id)).toEqual([1, 2]);
  });

  it('allows a payer who is not a participant', async () => {
    const [ann, bob] = await addPeople('Ann', 'Bob');
    const r = await post('/api/expenses', {
      description: 'Gift',
      paid_by: ann,
      amount_cents: 500,
      participants: [{ person_id: bob, shares: 3 }],
    });
    expect(r.status).toBe(201);
  });

  it('refuses invalid expenses with 422 and stores nothing', async () => {
    const [ann, bob] = await addPeople('Ann', 'Bob');
    const good = {
      description: 'Lunch',
      paid_by: ann,
      amount_cents: 100,
      participants: [{ person_id: ann }, { person_id: bob }],
    };
    const before = await fs.readFile(file, 'utf8');
    const bad: unknown[] = [
      { ...good, paid_by: 99 },
      { ...good, participants: [{ person_id: 99 }] },
      { ...good, participants: [{ person_id: ann }, { person_id: ann }] },
      { ...good, participants: [] },
      { ...good, participants: 'all' },
      { ...good, participants: [{ person_id: ann, shares: 0 }] },
      { ...good, participants: [{ person_id: ann, shares: 1001 }] },
      { ...good, participants: [{ person_id: ann, shares: 1.5 }] },
      { ...good, amount_cents: 0 },
      { ...good, amount_cents: 1_000_000_001 },
      { ...good, amount_cents: 1.5 },
      { ...good, amount_cents: '100' },
      { ...good, description: '  ' },
      { ...good, description: 'd'.repeat(101) },
      { ...good, description: undefined },
      { ...good, paid_by: 'Ann' },
    ];
    for (const body of bad) {
      expectError(await post('/api/expenses', body), 422);
    }
    expect((await get('/api/expenses')).body).toEqual([]);
    expect(await fs.readFile(file, 'utf8')).toBe(before);
    expect((await post('/api/expenses', { ...good, amount_cents: 1_000_000_000 })).status).toBe(201);
    expect((await post('/api/expenses', { ...good, description: 'd'.repeat(100) })).status).toBe(201);
  });
});

describe('payments (AC5)', () => {
  it('creates payments and lists them by rising id', async () => {
    const [ann, bob] = await addPeople('Ann', 'Bob');
    const r = await post('/api/payments', { from: bob, to: ann, amount_cents: 250 });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ id: 1, from: bob, to: ann, amount_cents: 250 });
    await post('/api/payments', { from: ann, to: bob, amount_cents: 1 });
    expect(((await get('/api/payments')).body as { id: number }[]).map((p) => p.id)).toEqual([1, 2]);
  });

  it('refuses invalid payments with 422', async () => {
    const [ann, bob] = await addPeople('Ann', 'Bob');
    expectError(await post('/api/payments', { from: ann, to: ann, amount_cents: 5 }), 422);
    expectError(await post('/api/payments', { from: ann, to: 99, amount_cents: 5 }), 422);
    expectError(await post('/api/payments', { from: 99, to: bob, amount_cents: 5 }), 422);
    expectError(await post('/api/payments', { from: ann, to: bob, amount_cents: 0 }), 422);
    expectError(await post('/api/payments', { from: ann, to: bob }), 422);
    expect((await get('/api/payments')).body).toEqual([]);
  });
});

describe('balances and settlement (AC6, AC7)', () => {
  it('is empty or zero without entries', async () => {
    expect((await get('/api/balances')).body).toEqual([]);
    expect((await get('/api/settlement')).body).toEqual([]);
    await addPeople('Ann', 'Bob');
    expect((await get('/api/balances')).body).toEqual([
      { person_id: 1, name: 'Ann', balance_cents: 0 },
      { person_id: 2, name: 'Bob', balance_cents: 0 },
    ]);
    expect((await get('/api/settlement')).body).toEqual([]);
  });

  it('computes balances and settlement from expenses and payments', async () => {
    const [ann, bob, cy] = await addPeople('Ann', 'Bob', 'Cy');
    await post('/api/expenses', {
      description: 'Dinner',
      paid_by: ann,
      amount_cents: 900,
      participants: [{ person_id: ann }, { person_id: bob }, { person_id: cy }],
    });
    await post('/api/payments', { from: bob, to: ann, amount_cents: 100 });
    const balances = (await get('/api/balances')).body as { balance_cents: number }[];
    expect(balances).toEqual([
      { person_id: ann, name: 'Ann', balance_cents: 500 },
      { person_id: bob, name: 'Bob', balance_cents: -200 },
      { person_id: cy, name: 'Cy', balance_cents: -300 },
    ]);
    expect((await get('/api/settlement')).body).toEqual([
      { from: cy, to: ann, amount_cents: 300 },
      { from: bob, to: ann, amount_cents: 200 },
    ]);

    await post('/api/payments', { from: cy, to: ann, amount_cents: 300 });
    await post('/api/payments', { from: bob, to: ann, amount_cents: 200 });
    expect((await get('/api/settlement')).body).toEqual([]);
  });
});

describe('deleting (AC8)', () => {
  it('deletes entries with 204 and an empty body, 404 when missing', async () => {
    const [ann, bob] = await addPeople('Ann', 'Bob');
    await post('/api/expenses', {
      description: 'Taxi',
      paid_by: ann,
      amount_cents: 300,
      participants: [{ person_id: bob }],
    });
    await post('/api/payments', { from: bob, to: ann, amount_cents: 300 });

    for (const url of ['/api/expenses/1', '/api/payments/1']) {
      const r = await del(url);
      expect(r.status).toBe(204);
      expect(r.text).toBe('');
      expectError(await del(url), 404);
    }
    const r = await del(`/api/people/${bob}`);
    expect(r.status).toBe(204);
    expect(r.text).toBe('');
    expectError(await del(`/api/people/${bob}`), 404);
    expect((await get('/api/people')).body).toEqual([{ id: ann, name: 'Ann' }]);
  });

  it('answers 404 for ids that are not numbers', async () => {
    await addPeople('Ann');
    for (const kind of ['people', 'expenses', 'payments']) {
      for (const id of ['abc', '1.0', '-1', '0', '1e3', '99999999999999999999']) {
        expectError(await del(`/api/${kind}/${id}`), 404);
      }
    }
    expect((await get('/api/people')).body).toHaveLength(1);
  });

  it('refuses to delete a person in an expense or payment with 409', async () => {
    const [ann, bob, cy, dee] = await addPeople('Ann', 'Bob', 'Cy', 'Dee');
    await post('/api/expenses', {
      description: 'Taxi',
      paid_by: ann,
      amount_cents: 300,
      participants: [{ person_id: bob }],
    });
    await post('/api/payments', { from: cy, to: dee, amount_cents: 10 });
    for (const id of [ann, bob, cy, dee]) {
      expectError(await del(`/api/people/${id}`), 409);
    }
    expect((await get('/api/people')).body).toHaveLength(4);
  });

  it('never reuses ids after deletion', async () => {
    await addPeople('Ann');
    await del('/api/people/1');
    const r = await post('/api/people', { name: 'Ann' });
    expect(r.body).toEqual({ id: 2, name: 'Ann' });
  });
});

describe('persistence (AC9)', () => {
  it('has every answered change in the data file', async () => {
    const [ann, bob] = await addPeople('Ann', 'Bob');
    let state = await readFileState();
    expect(state.people).toEqual([
      { id: ann, name: 'Ann' },
      { id: bob, name: 'Bob' },
    ]);
    await post('/api/expenses', {
      description: 'Taxi',
      paid_by: ann,
      amount_cents: 300,
      participants: [{ person_id: bob }],
    });
    await post('/api/payments', { from: bob, to: ann, amount_cents: 300 });
    state = await readFileState();
    expect(state.expenses).toHaveLength(1);
    expect(state.payments).toHaveLength(1);
    await del('/api/payments/1');
    expect((await readFileState()).payments).toEqual([]);
  });

  it('keeps all concurrent requests', async () => {
    const replies = await Promise.all(
      Array.from({ length: 25 }, (_, i) => post('/api/people', { name: `Person ${i}` })),
    );
    expect(replies.every((r) => r.status === 201)).toBe(true);
    const ids = replies.map((r) => (r.body as { id: number }).id);
    expect(new Set(ids).size).toBe(25);
    expect((await get('/api/people')).body).toHaveLength(25);
    expect((await readFileState()).people).toHaveLength(25);

    const reopened = await Store.open(file);
    expect(reopened.listPeople()).toHaveLength(25);
  });
});
