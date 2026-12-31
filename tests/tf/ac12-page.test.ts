// AC#12: GET / returns HTML page titled Splitpot; user text shown as text
// (the page script must not render user text via innerHTML).
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

function loadIndexHtml(): string {
  const candidates = [
    resolve(process.cwd(), 'public/index.html'),
    resolve(process.cwd(), '.worktree/public/index.html'),
    resolve(__dirname, '../../.worktree/public/index.html'),
    resolve(__dirname, '../../public/index.html'),
  ];
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('public/index.html not found');
  return readFileSync(found, 'utf8');
}

function loadAppJs(): string {
  const candidates = [
    resolve(process.cwd(), 'public/app.js'),
    resolve(process.cwd(), '.worktree/public/app.js'),
    resolve(__dirname, '../../.worktree/public/app.js'),
    resolve(__dirname, '../../public/app.js'),
  ];
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('public/app.js not found');
  return readFileSync(found, 'utf8');
}

describe('public/index.html (GET /)', () => {
  it('is an HTML document', () => {
    const html = loadIndexHtml();
    expect(html.toLowerCase()).toContain('<html');
  });

  it('has Splitpot in the title', () => {
    const html = loadIndexHtml();
    const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    expect(m).not.toBeNull();
    expect(m![1]).toContain('Splitpot');
  });

  it('does not use innerHTML to render user text', () => {
    const src = loadIndexHtml() + loadAppJs();
    expect(src).not.toMatch(/innerHTML/);
  });

  it('renders text via textContent or createTextNode', () => {
    const src = loadIndexHtml() + loadAppJs();
    expect(src).toMatch(/textContent|createTextNode|innerText/);
  });
});
