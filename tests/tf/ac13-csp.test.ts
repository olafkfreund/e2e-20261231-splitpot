// AC#13: Content-Security-Policy: default-src 'self'; no inline script/style/handlers
// GET / must set CSP exactly "default-src 'self'" and the HTML must have a script src,
// no inline script, no style element, no style attribute, no on* handler.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp, CONTENT_SECURITY_POLICY } from '../../src/app';
import { Store } from '../../src/store';

let server: Server;
let baseUrl: string;
let tmpDir: string;

beforeAll(async () => {
  tmpDir = await mkdtemp(path.join(tmpdir(), 'ac13-csp-'));
  const store = await Store.open(path.join(tmpDir, 'data.json'));
  const app = createApp(store);
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(tmpDir, { recursive: true, force: true });
});

describe('GET / Content-Security-Policy', () => {
  it("sets CSP header exactly to \"default-src 'self'\"", async () => {
    const res = await fetch(`${baseUrl}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toBe("default-src 'self'");
  });

  it('exports CONTENT_SECURITY_POLICY equal to default-src \'self\'', () => {
    expect(CONTENT_SECURITY_POLICY).toBe("default-src 'self'");
  });

  it('HTML includes an external script with src', async () => {
    const html = await (await fetch(`${baseUrl}/`)).text();
    expect(html).toMatch(/<script\b[^>]*\bsrc=/i);
  });

  it('HTML has no inline script', async () => {
    const html = await (await fetch(`${baseUrl}/`)).text();
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    for (const s of scripts) {
      expect(s[1]).toMatch(/\bsrc=/i);
      expect(s[2].trim()).toBe('');
    }
  });

  it('HTML has no style element', async () => {
    const html = await (await fetch(`${baseUrl}/`)).text();
    expect(html).not.toMatch(/<style\b/i);
  });

  it('HTML has no style attribute', async () => {
    const html = await (await fetch(`${baseUrl}/`)).text();
    expect(html).not.toMatch(/<[a-z][^>]*\sstyle\s*=/i);
  });

  it('HTML has no on* event handler attributes', async () => {
    const html = await (await fetch(`${baseUrl}/`)).text();
    expect(html).not.toMatch(/<[a-z][^>]*\son[a-z]+\s*=/i);
  });
});
