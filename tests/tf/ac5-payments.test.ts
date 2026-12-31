// Criterion (AC#5): POST /api/payments returns 201; from/to must be different
// existing people else 422. GET lists payments by id.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validatePaymentInput } from '../../src/validate';
import { createApp } from '../../src/app';
import { Store } from '../../src/store';

describe('validatePaymentInput (AC#5)', () => {
  it('accepts a payment between two different people', () => {
    expect(validatePaymentInput({ from: 1, to: 2, amount_cents: 10 })).toEqual({
      from: 1,
      to: 2,
      amount_cents: 10,
    });
  });

  it('rejects payment where from and to are the same person (422)', () => {
    expect(() => validatePaymentInput({ from: 1, to: 1, amount_cents: 10 })).toThrow(
      expect.objectContaining({ status: 422 }),
    );
  });
});

describe('POST /api/payments (AC#5)', () => {
  let dir: string;
  let server: Server;
  let base: string;

  async function post(url: string, body: unknown) {
    return fetch(base + url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'splitpot-ac5-'));
    const store = await Store.open(path.join(dir, 'data.json'));
    server = createApp(store).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await post('/api/people', { name: 'Alice' });
    await post('/api/people', { name: 'Bob' });
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });

  it('returns 201 for a payment between two different existing people', async () => {
    const res = await post('/api/payments', { from: 1, to: 2, amount_cents: 10 });
    expect(res.status).toBe(201);
  });

  it('returns 422 when from and to are the same person', async () => {
    const res = await post('/api/payments', { from: 1, to: 1, amount_cents: 10 });
    expect(res.status).toBe(422);
  });

  it('returns 422 when a person does not exist', async () => {
    const res = await post('/api/payments', { from: 1, to: 999, amount_cents: 10 });
    expect(res.status).toBe(422);
  });

  it('lists created payments by id', async () => {
    await post('/api/payments', { from: 1, to: 2, amount_cents: 10 });
    const res = await fetch(base + '/api/payments');
    const list = (await res.json()) as Array<{ id: number }>;
    expect(res.status).toBe(200);
    expect(list.map((p) => p.id)).toEqual([1]);
  });
});
