// AC#10: foreign data file causes non-zero exit and file left unchanged.
// Broken JSON or [1,2,3] data files make main exit non-zero and leave the file unchanged.
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DataFileError, parseState, readStateFile } from '../../src/store';
import { main } from '../../src/server';

describe('AC10: invalid data file', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'splitpot-'));
    file = path.join(dir, 'data.json');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('parseState rejects a non-object value', () => {
    expect(() => parseState('{not valid json')).toThrow(DataFileError);
  });

  it('parseState rejects [1,2,3]', () => {
    expect(() => parseState([1, 2, 3])).toThrow(DataFileError);
  });

  it('readStateFile rejects broken JSON', async () => {
    fs.writeFileSync(file, '{"broken": ');
    await expect(readStateFile(file)).rejects.toThrow(DataFileError);
  });

  it.each(['{"broken": ', '[1,2,3]'])(
    'main exits non-zero and leaves file unchanged for %s',
    async (content) => {
      fs.writeFileSync(file, content);
      const errors: string[] = [];
      const result = await main(['--port', '0', '--data', file], {
        out: () => {},
        err: (line) => errors.push(line),
      });
      expect(result.exitCode).not.toBe(0);
      expect(result.exitCode).not.toBeNull();
      expect(fs.readFileSync(file, 'utf8')).toBe(content);
    },
  );
});
