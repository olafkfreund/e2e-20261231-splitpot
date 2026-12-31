import { spawn, type ChildProcess } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_DATA_FILE,
  DEFAULT_HOST,
  DEFAULT_PORT,
  main,
  parseOptions,
  startServer,
  UsageError,
  type Output,
  type RunningServer,
} from '../src/server.js';
import { DataFileError } from '../src/store.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

let dir: string;
let file: string;
const running: RunningServer[] = [];

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'splitpot-server-'));
  file = path.join(dir, 'splitpot.json');
});

afterEach(async () => {
  while (running.length > 0) await running.pop()!.close();
  await fs.rm(dir, { recursive: true, force: true });
});

function captured(): Output & { outLines: string[]; errLines: string[] } {
  const outLines: string[] = [];
  const errLines: string[] = [];
  return { outLines, errLines, out: (l) => outLines.push(l), err: (l) => errLines.push(l) };
}

/** A non-loopback IPv4 address of this machine, if it has one. */
function externalIPv4(): string | undefined {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const info of list ?? []) {
      if (info.family === 'IPv4' && !info.internal) return info.address;
    }
  }
  return undefined;
}

function canConnect(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    socket.setTimeout(1000);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

describe('parseOptions', () => {
  it('uses the documented defaults', () => {
    expect(parseOptions([])).toEqual({ help: false, host: DEFAULT_HOST, port: DEFAULT_PORT, data: DEFAULT_DATA_FILE });
    expect(DEFAULT_HOST).toBe('127.0.0.1');
    expect(DEFAULT_PORT).toBe(8000);
    expect(DEFAULT_DATA_FILE).toBe('splitpot.json');
  });

  it('reads --host, --port and --data in both spellings', () => {
    expect(parseOptions(['--host', '0.0.0.0', '--port', '9001', '--data', 'x.json'])).toEqual({
      help: false,
      host: '0.0.0.0',
      port: 9001,
      data: 'x.json',
    });
    expect(parseOptions(['--port=0', '--data=/tmp/y.json'])).toMatchObject({ port: 0, data: '/tmp/y.json' });
  });

  it('recognises --help', () => {
    expect(parseOptions(['--help'])).toEqual({ help: true });
    expect(parseOptions(['-h'])).toEqual({ help: true });
  });

  it.each([
    [['--port', 'abc']],
    [['--port', '-1']],
    [['--port', '65536']],
    [['--port', '80.5']],
    [['--port', '']],
    [['--host', '']],
    [['--data', '']],
    [['--port']],
    [['--bogus']],
    [['positional']],
  ])('refuses %j', (argv) => {
    expect(() => parseOptions(argv)).toThrow(UsageError);
  });
});

describe('startServer', () => {
  it('creates the data file when it is missing and serves the API', async () => {
    const srv = await startServer({ host: '127.0.0.1', port: 0, data: file });
    running.push(srv);
    const state = JSON.parse(await fs.readFile(file, 'utf8')) as unknown;
    expect(state).toEqual({ people: [], expenses: [], payments: [], next_ids: { person: 1, expense: 1, payment: 1 } });

    const health = await fetch(`${srv.url}/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: 'ok' });

    const created = await fetch(`${srv.url}/api/people`, { method: 'POST', body: JSON.stringify({ name: 'Ann' }) });
    expect(created.status).toBe(201);
    const saved = JSON.parse(await fs.readFile(file, 'utf8')) as { people: unknown[] };
    expect(saved.people).toEqual([{ id: 1, name: 'Ann' }]);
  });

  it('keeps data and ids across a restart', async () => {
    let srv = await startServer({ host: '127.0.0.1', port: 0, data: file });
    await fetch(`${srv.url}/api/people`, { method: 'POST', body: JSON.stringify({ name: 'Ann' }) });
    const bob = await fetch(`${srv.url}/api/people`, { method: 'POST', body: JSON.stringify({ name: 'Bob' }) });
    await fetch(`${srv.url}/api/people/${((await bob.json()) as { id: number }).id}`, { method: 'DELETE' });
    await srv.close();

    srv = await startServer({ host: '127.0.0.1', port: 0, data: file });
    running.push(srv);
    expect(await (await fetch(`${srv.url}/api/people`)).json()).toEqual([{ id: 1, name: 'Ann' }]);
    const cy = await fetch(`${srv.url}/api/people`, { method: 'POST', body: JSON.stringify({ name: 'Cy' }) });
    expect(await cy.json()).toEqual({ id: 3, name: 'Cy' });
  });

  it.each([
    ['broken JSON', '{"people": ['],
    ['a list', '[1, 2, 3]'],
    ['an empty file', ''],
    ['an object missing fields', '{"people": []}'],
  ])('refuses %s and leaves the file unchanged', async (_name, content) => {
    await fs.writeFile(file, content);
    const before = await fs.stat(file);
    await expect(startServer({ host: '127.0.0.1', port: 0, data: file })).rejects.toBeInstanceOf(DataFileError);
    expect(await fs.readFile(file, 'utf8')).toBe(content);
    expect((await fs.stat(file)).mtimeMs).toBe(before.mtimeMs);
    expect((await fs.readdir(dir)).sort()).toEqual(['splitpot.json']);
  });

  it('rejects when the port is already taken', async () => {
    const first = await startServer({ host: '127.0.0.1', port: 0, data: file });
    running.push(first);
    const port = (first.server.address() as AddressInfo).port;
    await expect(startServer({ host: '127.0.0.1', port, data: file })).rejects.toMatchObject({ code: 'EADDRINUSE' });
  });
});

describe('main', () => {
  it('listens on 127.0.0.1 when no --host is given', async () => {
    const out = captured();
    const result = await main(['--port', '0', '--data', file], out);
    expect(result.exitCode).toBeNull();
    if (result.exitCode !== null) return;
    running.push(result.running);
    expect((result.running.server.address() as AddressInfo).address).toBe('127.0.0.1');
    expect(out.outLines.join('\n')).toContain('listening on http://127.0.0.1:');
  });

  it('returns exit code 1 for an invalid data file and leaves it unchanged', async () => {
    await fs.writeFile(file, '[1, 2, 3]');
    const out = captured();
    const result = await main(['--port', '0', '--data', file], out);
    expect(result).toEqual({ exitCode: 1 });
    expect(out.errLines.join('\n')).toContain('invalid data file');
    expect(await fs.readFile(file, 'utf8')).toBe('[1, 2, 3]');
  });

  it('returns exit code 2 with usage for bad arguments', async () => {
    const out = captured();
    expect(await main(['--port', 'nope'], out)).toEqual({ exitCode: 2 });
    expect(out.errLines.join('\n')).toContain('usage:');
  });

  it('prints usage and returns 0 for --help', async () => {
    const out = captured();
    expect(await main(['--help'], out)).toEqual({ exitCode: 0 });
    expect(out.outLines.join('\n')).toContain('--data FILE');
  });
});

describe('compiled entry point', () => {
  let buildDir: string;
  let outDir: string;
  let child: ChildProcess | undefined;

  beforeAll(async () => {
    // Compile into a temporary directory that can still resolve the project's
    // node_modules, so the test does not depend on (or overwrite) dist/.
    buildDir = await fs.mkdtemp(path.join(os.tmpdir(), 'splitpot-dist-'));
    await fs.symlink(path.join(ROOT, 'node_modules'), path.join(buildDir, 'node_modules'), 'dir');
    outDir = path.join(buildDir, 'dist');
    const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
    await new Promise<void>((resolve, reject) => {
      const p = spawn(process.execPath, [tsc, '-p', path.join(ROOT, 'tsconfig.json'), '--outDir', outDir], {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      p.stdout.on('data', (d: Buffer) => (output += d.toString()));
      p.stderr.on('data', (d: Buffer) => (output += d.toString()));
      p.once('error', reject);
      p.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`tsc failed:\n${output}`))));
    });
  }, 60000);

  afterEach(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((resolve) => child!.once('exit', resolve));
      child.kill('SIGKILL');
      await exited;
    }
    child = undefined;
  });

  afterAll(async () => {
    await fs.rm(buildDir, { recursive: true, force: true });
  });

  function run(args: string[]): { proc: ChildProcess; exit: Promise<number | null>; output: () => string } {
    const proc = spawn(process.execPath, [path.join(outDir, 'server.js'), ...args], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child = proc;
    let output = '';
    proc.stdout!.on('data', (d: Buffer) => (output += d.toString()));
    proc.stderr!.on('data', (d: Buffer) => (output += d.toString()));
    const exit = new Promise<number | null>((resolve) => proc.once('exit', (code) => resolve(code)));
    return { proc, exit, output: () => output };
  }

  async function waitForUrl(output: () => string, exit: Promise<number | null>): Promise<string> {
    const deadline = Date.now() + 10000;
    let exited = false;
    void exit.then(() => (exited = true));
    while (Date.now() < deadline) {
      const match = /listening on (http:\/\/\S+)/.exec(output());
      if (match) return match[1];
      if (exited) throw new Error(`server exited early:\n${output()}`);
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`server did not start:\n${output()}`);
  }

  it('exits non-zero on [1, 2, 3] and leaves the file unchanged', async () => {
    await fs.writeFile(file, '[1, 2, 3]');
    const { exit, output } = run(['--port', '0', '--data', file]);
    const code = await exit;
    expect(code).not.toBe(0);
    expect(code).not.toBeNull();
    expect(output()).toContain('invalid data file');
    expect(await fs.readFile(file, 'utf8')).toBe('[1, 2, 3]');
  });

  it('exits non-zero on broken JSON and leaves the file unchanged', async () => {
    await fs.writeFile(file, '{not json');
    const { exit } = run(['--port', '0', '--data', file]);
    expect(await exit).toBe(1);
    expect(await fs.readFile(file, 'utf8')).toBe('{not json');
  });

  it('creates the file, binds to 127.0.0.1 only, survives kill -9 and stops on SIGTERM', async () => {
    let r = run(['--port', '0', '--data', file]);
    let url = await waitForUrl(r.output, r.exit);
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toMatchObject({ people: [] });

    const port = Number(new URL(url).port);
    const external = externalIPv4();
    if (external) expect(await canConnect(external, port)).toBe(false);

    const res = await fetch(`${url}/api/people`, { method: 'POST', body: JSON.stringify({ name: 'Ann' }) });
    expect(res.status).toBe(201);
    r.proc.kill('SIGKILL');
    await r.exit;

    r = run(['--port', '0', '--data', file]);
    url = await waitForUrl(r.output, r.exit);
    expect(await (await fetch(`${url}/api/people`)).json()).toEqual([{ id: 1, name: 'Ann' }]);
    r.proc.kill('SIGTERM');
    expect(await r.exit).toBe(0);
  });

  it('defaults the data file to splitpot.json in the working directory', async () => {
    const r = run(['--port', '0']);
    await waitForUrl(r.output, r.exit);
    expect(JSON.parse(await fs.readFile(path.join(dir, 'splitpot.json'), 'utf8'))).toMatchObject({ people: [] });
  });
});
