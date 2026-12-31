// Criterion (AC#9): every change is in the data file before the response;
// atomic replace; concurrent requests kept.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { writeStateFile, Store } from '../../src/store';
import type { State } from '../../src/types';

let dir: string;
let file: string;

const asState = (value: unknown): State => value as State;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-ac9-'));
  file = path.join(dir, 'data.json');
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('writeStateFile persistence', () => {
  it('creates the data file when it is missing', async () => {
    expect(fs.existsSync(file)).toBe(false);
    await writeStateFile(file, asState({ groups: [{ id: 'g1' }] }));
    expect(fs.existsSync(file)).toBe(true);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ groups: [{ id: 'g1' }] });
  });

  it('has the change in the file by the time the write resolves', async () => {
    await writeStateFile(file, asState({ n: 1 }));
    await writeStateFile(file, asState({ n: 2 }));
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ n: 2 });
  });

  it('replaces atomically, leaving no temporary files behind', async () => {
    await writeStateFile(file, asState({ n: 1 }));
    await writeStateFile(file, asState({ n: 2 }));
    expect(fs.readdirSync(dir)).toEqual(['data.json']);
  });

  it('keeps the file valid JSON through 20 concurrent writes', async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => writeStateFile(file, asState({ n: i }))),
    );
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(typeof parsed.n).toBe('number');
    expect(fs.readdirSync(dir)).toEqual(['data.json']);
  });
});

describe('Store concurrent changes', () => {
  it('keeps all 20 concurrent additions in the data file', async () => {
    const store = await Store.open(file);
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => store.addPerson({ name: `person${i}` })),
    );
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(onDisk.people).toHaveLength(20);
  });
});
