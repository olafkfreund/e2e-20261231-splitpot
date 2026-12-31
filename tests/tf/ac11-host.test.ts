// AC#11: without --host the service accepts connections on 127.0.0.1 only
import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { parseOptions as parseArgs } from '../../src/server';

const parseOptions = (argv: string[]) => parseArgs(argv) as { help: false; host: string; port: number; data: string };

describe('ac11-host: default host is 127.0.0.1', () => {
  let server: http.Server | undefined;

  afterEach(async () => {
    if (server && server.listening) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    server = undefined;
  });

  it('defaults host to 127.0.0.1 when no --host is given', () => {
    const opts = parseOptions([]);
    expect(opts.host).toBe('127.0.0.1');
  });

  it('uses the explicit host when --host is given', () => {
    const opts = parseOptions(['--host', '0.0.0.0']);
    expect(opts.host).toBe('0.0.0.0');
  });

  it('a server listening on the default host is bound to 127.0.0.1', async () => {
    const opts = parseOptions([]);
    server = http.createServer((_req, res) => res.end('ok'));
    await new Promise<void>((resolve) => server!.listen(0, opts.host, () => resolve()));
    const addr = server.address() as AddressInfo;
    expect(addr.address).toBe('127.0.0.1');
  });
});
