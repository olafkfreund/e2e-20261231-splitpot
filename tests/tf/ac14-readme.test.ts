// AC#14: README.md names npm ci, npm run build, npm start and npm test
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const candidates = [
  resolve(process.cwd(), 'README.md'),
  resolve(process.cwd(), '.worktree', 'README.md'),
  resolve(__dirname, '..', '..', '.worktree', 'README.md'),
  resolve(__dirname, '..', '..', 'README.md'),
];
const readmePath = candidates.find((p) => existsSync(p)) ?? candidates[0];

describe('README.md', () => {
  const content = existsSync(readmePath) ? readFileSync(readmePath, 'utf8') : '';

  it('exists and is non-empty', () => {
    expect(content.length).toBeGreaterThan(0);
  });

  it('mentions npm ci', () => {
    expect(content).toContain('npm ci');
  });

  it('mentions npm run build', () => {
    expect(content).toContain('npm run build');
  });

  it('mentions npm start', () => {
    expect(content).toContain('npm start');
  });

  it('mentions npm test', () => {
    expect(content).toContain('npm test');
  });
});
