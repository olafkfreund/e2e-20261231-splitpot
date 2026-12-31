// AC#8: DELETE returns 204, 404 when missing, 409 for referenced person
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/app';
import { Store } from '../../src/store';

let server: http.Server;
let base: string;
let tmpDir: string;

async function call(method: string, p: string, body?: unknown) {
  const res = await fetch(base + '/api' + p, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = undefined;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: res.status, text, json };
}

async function createPerson(name: string) {
  const r = await call('POST', '/people', { name });
  expect(r.status).toBe(201);
  return r.json.id as number;
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ac8-delete-'));
  const store = await Store.open(path.join(tmpDir, 'data.json'));
  server = http.createServer(createApp(store));
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('DELETE /people/:id', () => {
  it('returns 204 with an empty body for an unreferenced person', async () => {
    const id = await createPerson('Alice');
    const r = await call('DELETE', `/people/${id}`);
    expect(r.status).toBe(204);
    expect(r.text).toBe('');
  });

  it('returns 404 when deleting the same person a second time', async () => {
    const id = await createPerson('Bob');
    await call('DELETE', `/people/${id}`);
    const r = await call('DELETE', `/people/${id}`);
    expect(r.status).toBe(404);
  });

  it('returns 404 for a missing id', async () => {
    const r = await call('DELETE', '/people/999999');
    expect(r.status).toBe(404);
  });

  it('returns 404 for a non-numeric id', async () => {
    const r = await call('DELETE', '/people/abc');
    expect(r.status).toBe(404);
  });

  it('returns 409 for a person referenced by an expense', async () => {
    const payer = await createPerson('Carol');
    const other = await createPerson('Dave');
    const e = await call('POST', '/expenses', {
      description: 'Dinner',
      amount_cents: 2000,
      paid_by: payer,
      participants: [{ person_id: payer }, { person_id: other }],
    });
    expect(e.status).toBe(201);
    const r = await call('DELETE', `/people/${payer}`);
    expect(r.status).toBe(409);
  });

  it('returns 409 for a person referenced by a payment', async () => {
    const from = await createPerson('Erin');
    const to = await createPerson('Frank');
    const p = await call('POST', '/payments', {
      from,
      to,
      amount_cents: 500,
    });
    expect(p.status).toBe(201);
    const r = await call('DELETE', `/people/${to}`);
    expect(r.status).toBe(409);
  });
});
