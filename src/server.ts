import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createApp, type AppOptions } from './app.js';
import { DataFileError, Store } from './store.js';

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 8000;
export const DEFAULT_DATA_FILE = 'splitpot.json';

export const USAGE = `usage: splitpot [--host HOST] [--port PORT] [--data FILE]

  --host HOST   address to listen on (default ${DEFAULT_HOST})
  --port PORT   port to listen on, 0 to 65535 (default ${DEFAULT_PORT})
  --data FILE   JSON data file, created when missing (default ${DEFAULT_DATA_FILE})
  --help        show this help`;

/** Thrown for command-line arguments the server does not accept. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

export interface ServerOptions {
  host: string;
  port: number;
  data: string;
}

export type ParsedArgs = { help: true } | ({ help: false } & ServerOptions);

function parsePort(raw: string): number {
  if (!/^\d{1,5}$/.test(raw)) throw new UsageError(`--port must be a whole number from 0 to 65535, got ${JSON.stringify(raw)}`);
  const port = Number(raw);
  if (port > 65535) throw new UsageError(`--port must be a whole number from 0 to 65535, got ${JSON.stringify(raw)}`);
  return port;
}

/** Parses the command line (without the node and script paths). */
export function parseOptions(argv: string[]): ParsedArgs {
  let values: { host?: string; port?: string; data?: string; help?: boolean };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        host: { type: 'string' },
        port: { type: 'string' },
        data: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }
  if (values.help) return { help: true };
  const host = values.host ?? DEFAULT_HOST;
  if (host.trim() === '') throw new UsageError('--host must not be empty');
  const data = values.data ?? DEFAULT_DATA_FILE;
  if (data.trim() === '') throw new UsageError('--data must not be empty');
  const port = values.port === undefined ? DEFAULT_PORT : parsePort(values.port);
  return { help: false, host, port, data };
}

export interface RunningServer {
  server: Server;
  store: Store;
  /** Base URL, e.g. http://127.0.0.1:8000 */
  url: string;
  close(): Promise<void>;
}

function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error): void => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = (): void => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

/**
 * Opens (or creates) the data file and starts listening. Rejects with
 * DataFileError, leaving the file unchanged, when the file is not valid.
 */
export async function startServer(options: ServerOptions, appOptions: AppOptions = {}): Promise<RunningServer> {
  const store = await Store.open(options.data);
  const app = createApp(store, appOptions);
  const server = createServer(app);
  await listen(server, options.port, options.host);
  const address = server.address() as AddressInfo;
  const hostForUrl = address.family === 'IPv6' ? `[${address.address}]` : address.address;
  return {
    server,
    store,
    url: `http://${hostForUrl}:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
        server.closeAllConnections();
      }),
  };
}

export interface Output {
  out(line: string): void;
  err(line: string): void;
}

const consoleOutput: Output = {
  out: (line) => console.log(line),
  err: (line) => console.error(line),
};

export type MainResult = { exitCode: number } | { exitCode: null; running: RunningServer };

/**
 * Runs the command line. Returns the running server, or an exit code when the
 * server did not start (0 for --help, 2 for bad arguments, 1 otherwise).
 */
export async function main(argv: string[], output: Output = consoleOutput): Promise<MainResult> {
  let parsed: ParsedArgs;
  try {
    parsed = parseOptions(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    output.err(`splitpot: ${err.message}`);
    output.err(USAGE);
    return { exitCode: 2 };
  }
  if (parsed.help) {
    output.out(USAGE);
    return { exitCode: 0 };
  }
  const { host, port, data } = parsed;
  try {
    const running = await startServer({ host, port, data });
    output.out(`splitpot listening on ${running.url} (data file ${path.resolve(data)})`);
    return { exitCode: null, running };
  } catch (err) {
    if (err instanceof DataFileError) {
      output.err(`splitpot: ${path.resolve(data)}: ${err.message}; the file was left unchanged`);
    } else {
      const message = err instanceof Error ? err.message : String(err);
      output.err(`splitpot: cannot start: ${message}`);
    }
    return { exitCode: 1 };
  }
}

function isEntryPoint(): boolean {
  const script = process.argv[1];
  if (!script) return false;
  try {
    return realpathSync(script) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  const result = await main(process.argv.slice(2));
  if (result.exitCode !== null) {
    process.exit(result.exitCode);
  }
  const { running } = result;
  const shutdown = (): void => {
    running.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
