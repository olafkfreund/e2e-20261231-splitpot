// AC#1: GET /health returns 200 with {"status": "ok"}
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../../src/app';
import { Store } from '../../src/store';

describe('GET /health', () => {
  let server: Server;
  let baseUrl: string;
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'tf-health-'));
    const store = await Store.open(path.join(dir, 'data.json'));
    const app = createApp(store);
    server = await new Promise<Server>((resolve) => {
      const s: Server = app.listen(0, () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  it('returns 200 status', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
  });

  it('returns {"status": "ok"} as the body', async () => {
    const res = await fetch(`${baseUrl}/health`);
    const body = await res.json();
    expect(body).toEqual({ status: 'ok' });
  });
});
