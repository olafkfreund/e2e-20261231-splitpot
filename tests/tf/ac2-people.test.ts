// Criterion (AC#2): POST /api/people returns 201; 422 on bad name; 409 on duplicate;
// list by rising id. Names are trimmed; bad length -> 422; duplicate ignoring case -> 409.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../../src/app.js';
import { Store } from '../../src/store.js';

let dir: string;
let server: Server;
let base: string;

async function post(body: unknown) {
  return fetch(`${base}/api/people`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'splitpot-'));
  const store = await Store.open(path.join(dir, 'data.json'));
  const app = createApp(store);
  server = await new Promise<Server>((resolve) => {
    const s: Server = app.listen(0, () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(dir, { recursive: true, force: true });
});

describe('POST /api/people', () => {
  it('returns 201 and trims the name', async () => {
    const res = await post({ name: '  Alice  ' });
    expect(res.status).toBe(201);
    const body: any = await res.json();
    expect(body.name).toBe('Alice');
  });

  it('returns 422 on empty name', async () => {
    const res = await post({ name: '   ' });
    expect(res.status).toBe(422);
  });

  it('returns 422 on name longer than 50 characters', async () => {
    const name = 'a'.repeat(51);
    expect(name.length).toBe(51);
    const res = await post({ name });
    expect(res.status).toBe(422);
  });

  it('returns 409 on duplicate name ignoring case', async () => {
    expect((await post({ name: 'Bob' })).status).toBe(201);
    const res = await post({ name: 'bOB' });
    expect(res.status).toBe(409);
  });
});

describe('GET /api/people', () => {
  it('lists people by rising id', async () => {
    await post({ name: 'Alice' });
    await post({ name: 'Bob' });
    await post({ name: 'Carol' });
    const res = await fetch(`${base}/api/people`);
    expect(res.status).toBe(200);
    const list: any[] = await res.json();
    expect(list.map((p) => p.name)).toEqual(['Alice', 'Bob', 'Carol']);
    const ids = list.map((p) => p.id);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
  });
});
