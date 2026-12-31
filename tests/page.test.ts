import { promises as fs } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, DEFAULT_PUBLIC_DIR } from '../src/app.js';
import { Store } from '../src/store.js';

let dir: string;
let file: string;
let server: Server;
let base: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'splitpot-page-'));
  file = path.join(dir, 'splitpot.json');
  const store = await Store.open(file);
  // The real public/ directory: these tests check the page that ships.
  const app = createApp(store);
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(dir, { recursive: true, force: true });
});

async function getText(url: string): Promise<{ res: Response; text: string }> {
  const res = await fetch(base + url);
  return { res, text: await res.text() };
}

async function apiPost(url: string, body: unknown): Promise<{ status: number; body: unknown }> {
  const res = await fetch(base + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function apiGet(url: string): Promise<unknown> {
  const res = await fetch(base + url);
  expect(res.status).toBe(200);
  return res.json();
}

// ------------------------------------------------------------------ static page checks

describe('page markup and headers (AC12, AC13)', () => {
  it('GET / serves HTML titled Splitpot with the exact CSP header', async () => {
    const { res, text } = await getText('/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/html/);
    expect(res.headers.get('content-security-policy')).toBe("default-src 'self'");
    const title = /<title>([^<]*)<\/title>/i.exec(text);
    expect(title).not.toBeNull();
    expect(title![1]).toContain('Splitpot');
  });

  it('loads its script and style as separate files served by the app', async () => {
    const { text } = await getText('/');
    const scriptSrcs = [...text.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)].map((m) => m[1]);
    expect(scriptSrcs.length).toBeGreaterThanOrEqual(1);
    const styleHrefs = [...text.matchAll(/<link\b[^>]*rel\s*=\s*["']stylesheet["'][^>]*>/gi)].map(
      (m) => /href\s*=\s*["']([^"']+)["']/i.exec(m[0])?.[1],
    );
    expect(styleHrefs.length).toBeGreaterThanOrEqual(1);
    for (const src of [...scriptSrcs, ...styleHrefs]) {
      expect(src).toBeDefined();
      // Same origin only: no scheme and no protocol-relative URL.
      expect(src).not.toMatch(/^([a-z]+:)?\/\//i);
      const { res } = await getText(new URL(src!, `${base}/`).pathname);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-security-policy')).toBe("default-src 'self'");
    }
    expect((await getText(scriptSrcs[0])).res.headers.get('content-type')).toMatch(/javascript/);
  });

  it('has no inline script, <style> element, style attribute or on... handler', async () => {
    const { text } = await getText('/');
    for (const m of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      expect(m[1]).toMatch(/\bsrc\s*=/i);
      expect(m[2].trim()).toBe('');
    }
    expect(text).not.toMatch(/<style\b/i);
    const tags = text.match(/<[a-z][^>]*>/gi) ?? [];
    for (const tag of tags) {
      expect(tag).not.toMatch(/\sstyle\s*=/i);
      expect(tag).not.toMatch(/\son[a-z]+\s*=/i);
    }
    expect(text).not.toMatch(/javascript:/i);
  });

  it('the script never builds HTML from strings', async () => {
    const { text } = await getText('/app.js');
    expect(text).not.toMatch(/\.innerHTML\b|\.outerHTML\b|insertAdjacentHTML|document\.write|\beval\s*\(|new Function/);
    expect(text).not.toMatch(/setAttribute\(\s*['"]on/i);
  });

  it('the script uses the JSON API', async () => {
    const { text } = await getText('/app.js');
    for (const route of ['/api/people', '/api/expenses', '/api/payments', '/api/balances', '/api/settlement']) {
      expect(text).toContain(route);
    }
  });
});

// ------------------------------------------------------------------ a minimal DOM to run app.js

type Listener = (event: FakeEvent) => unknown;

interface FakeEvent {
  type: string;
  target: FakeElement;
  preventDefault(): void;
}

class FakeText {
  constructor(public data: string) {}
  get textContent(): string {
    return this.data;
  }
}

class FakeElement {
  readonly tagName: string;
  readonly attrs = new Map<string, string>();
  children: (FakeElement | FakeText)[] = [];
  parent: FakeElement | null = null;
  className = '';
  hidden = false;
  disabled = false;
  checked = false;
  private ownValue = '';
  private listeners = new Map<string, Listener[]>();

  constructor(
    tag: string,
    private readonly doc: FakeDocument,
  ) {
    this.tagName = tag.toUpperCase();
  }

  get id(): string {
    return this.attrs.get('id') ?? '';
  }

  get value(): string {
    return this.ownValue;
  }

  set value(v: string) {
    this.ownValue = String(v);
  }

  get textContent(): string {
    return this.children.map((c) => c.textContent).join('');
  }

  set textContent(text: string) {
    this.replaceChildren(new FakeText(String(text)));
  }

  set innerHTML(_html: string) {
    this.doc.htmlWrites += 1;
    throw new Error('innerHTML must not be used');
  }

  setAttribute(name: string, value: string): void {
    if (/^on/i.test(name)) this.doc.htmlWrites += 1;
    this.attrs.set(name, String(value));
    if (name === 'value') this.ownValue = String(value);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  append(...nodes: (FakeElement | FakeText | string)[]): void {
    for (const node of nodes) {
      const child = typeof node === 'string' ? new FakeText(node) : node;
      if (child instanceof FakeElement) child.parent = this;
      this.children.push(child);
    }
  }

  replaceChildren(...nodes: (FakeElement | FakeText | string)[]): void {
    this.children = [];
    this.append(...nodes);
  }

  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  /** Runs the listeners and returns their (possibly async) results. */
  dispatch(type: string): Promise<unknown[]> {
    const event: FakeEvent = { type, target: this, preventDefault: () => undefined };
    return Promise.all((this.listeners.get(type) ?? []).map((fn) => fn(event)));
  }

  focus(): void {
    this.doc.activeElement = this;
  }

  /** Supports only the selector app.js uses: `button[type="submit"]`. */
  querySelector(selector: string): FakeElement | null {
    if (selector !== 'button[type="submit"]') throw new Error(`unsupported selector ${selector}`);
    return this.descendants().find((e) => e.tagName === 'BUTTON' && e.getAttribute('type') === 'submit') ?? null;
  }

  descendants(): FakeElement[] {
    const out: FakeElement[] = [];
    for (const c of this.children) {
      if (c instanceof FakeElement) out.push(c, ...c.descendants());
    }
    return out;
  }
}

class FakeDocument {
  readyState = 'complete';
  activeElement: FakeElement | null = null;
  htmlWrites = 0;
  readonly byId = new Map<string, FakeElement>();

  createElement(tag: string): FakeElement {
    return new FakeElement(tag, this);
  }

  getElementById(id: string): FakeElement | null {
    return this.byId.get(id) ?? null;
  }

  addEventListener(): void {
    // readyState is 'complete', so app.js starts at once.
  }
}

interface Page {
  doc: FakeDocument;
  $(id: string): FakeElement;
}

/** Builds the elements with an id from index.html and runs app.js against the live server. */
async function loadPage(): Promise<Page> {
  const html = await fs.readFile(path.join(DEFAULT_PUBLIC_DIR, 'index.html'), 'utf8');
  const script = await fs.readFile(path.join(DEFAULT_PUBLIC_DIR, 'app.js'), 'utf8');
  const doc = new FakeDocument();
  for (const m of html.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)) {
    const id = /\sid\s*=\s*"([^"]+)"/i.exec(m[2])?.[1];
    if (!id) continue;
    const node = doc.createElement(m[1]);
    node.setAttribute('id', id);
    node.hidden = /\shidden\b/i.test(m[2]);
    doc.byId.set(id, node);
    if (node.tagName === 'FORM') {
      const submit = doc.createElement('button');
      submit.setAttribute('type', 'submit');
      node.append(submit);
    }
  }
  const pageFetch = (url: string, init?: RequestInit) => fetch(new URL(url, `${base}/`), init);
  const context = vm.createContext({ document: doc, fetch: pageFetch, window: {}, console });
  vm.runInContext(script, context, { filename: 'app.js' });
  const page: Page = {
    doc,
    $(id: string) {
      const node = doc.getElementById(id);
      if (!node) throw new Error(`missing #${id}`);
      return node;
    },
  };
  await waitFor(() => page.$('people-empty').hidden === false || page.$('people-list').children.length > 0);
  return page;
}

async function waitFor(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out waiting for the page');
    await new Promise((r) => setTimeout(r, 10));
  }
}

function texts(list: FakeElement): string[] {
  return list.children.map((c) => c.textContent);
}

function deleteButtonOf(item: FakeElement | FakeText): FakeElement {
  const button = (item as FakeElement).descendants().find((e) => e.tagName === 'BUTTON');
  if (!button) throw new Error('no delete button');
  return button;
}

async function submit(page: Page, formId: string): Promise<void> {
  await page.$(formId).dispatch('submit');
}

async function addPerson(page: Page, name: string): Promise<void> {
  page.$('person-name').value = name;
  await submit(page, 'person-form');
}

function participantRow(page: Page, name: string): { check: FakeElement; shares: FakeElement } {
  const row = page
    .$('participants-list')
    .children.find((r) => (r as FakeElement).descendants().some((e) => e.tagName === 'LABEL' && e.textContent === name)) as
    | FakeElement
    | undefined;
  if (!row) throw new Error(`no participant row for ${name}`);
  const inputs = row.descendants().filter((e) => e.tagName === 'INPUT');
  return {
    check: inputs.find((e) => e.getAttribute('type') === 'checkbox')!,
    shares: inputs.find((e) => e.getAttribute('type') === 'number')!,
  };
}

async function personId(name: string): Promise<number> {
  const people = (await apiGet('/api/people')) as { id: number; name: string }[];
  const person = people.find((p) => p.name === name);
  if (!person) throw new Error(`no person ${name}`);
  return person.id;
}

// ------------------------------------------------------------------ behaviour

describe('page behaviour through the API (AC12)', () => {
  it('starts empty', async () => {
    const page = await loadPage();
    expect(page.$('people-empty').hidden).toBe(false);
    expect(page.$('expenses-empty').hidden).toBe(false);
    expect(page.$('payments-empty').hidden).toBe(false);
    expect(page.$('settlement-empty').hidden).toBe(false);
    expect(page.$('message').hidden).toBe(true);
  });

  it('adds and deletes people', async () => {
    const page = await loadPage();
    await addPerson(page, 'Ann');
    await addPerson(page, 'Bob');
    expect(page.$('people-list').children.map((li) => (li as FakeElement).children[0].textContent)).toEqual(['Ann', 'Bob']);
    expect(page.$('person-name').value).toBe('');
    expect(page.$('people-empty').hidden).toBe(true);
    expect(((await apiGet('/api/people')) as unknown[]).length).toBe(2);

    await deleteButtonOf(page.$('people-list').children[0]).dispatch('click');
    await waitFor(() => page.$('people-list').children.length === 1);
    expect(page.$('people-list').children[0].textContent).toContain('Bob');
    expect(await apiGet('/api/people')).toEqual([{ id: 2, name: 'Bob' }]);
  });

  it('shows the reason of a refused request', async () => {
    const page = await loadPage();
    await addPerson(page, 'Ann');
    await addPerson(page, 'ann');
    expect(page.$('message').hidden).toBe(false);
    const reason = page.$('message-text').textContent;
    expect(reason.length).toBeGreaterThan(0);
    expect(reason).not.toMatch(/^Conflict$/);
    expect(page.$('person-name').value).toBe('ann');
    expect(((await apiGet('/api/people')) as unknown[]).length).toBe(1);

    await page.$('message-close').dispatch('click');
    expect(page.$('message').hidden).toBe(true);

    // A refused delete (person used in an expense) shows the server's reason too.
    const ann = await personId('Ann');
    expect(
      (
        await apiPost('/api/expenses', {
          description: 'Taxi',
          paid_by: ann,
          amount_cents: 500,
          participants: [{ person_id: ann }],
        })
      ).status,
    ).toBe(201);
    await deleteButtonOf(page.$('people-list').children[0]).dispatch('click');
    await waitFor(() => page.$('message').hidden === false);
    expect(page.$('message-text').textContent.length).toBeGreaterThan(0);
    expect(((await apiGet('/api/people')) as unknown[]).length).toBe(1);
  });

  it('adds an expense with chosen participants and shares, shows balances and settlement, and deletes it', async () => {
    const page = await loadPage();
    for (const name of ['Ann', 'Bob', 'Cy']) await addPerson(page, name);
    const [ann, bob, cy] = [await personId('Ann'), await personId('Bob'), await personId('Cy')];

    page.$('expense-description').value = 'Dinner';
    page.$('expense-amount').value = '30.00';
    page.$('expense-paid-by').value = String(ann);
    const cyRow = participantRow(page, 'Cy');
    cyRow.check.checked = false;
    await cyRow.check.dispatch('change');
    const bobRow = participantRow(page, 'Bob');
    bobRow.shares.value = '2';
    await bobRow.shares.dispatch('input');
    await submit(page, 'expense-form');

    expect(page.$('message').hidden).toBe(true);
    const expenses = (await apiGet('/api/expenses')) as {
      description: string;
      amount_cents: number;
      paid_by: number;
      participants: { person_id: number; shares: number; owes_cents: number }[];
    }[];
    expect(expenses).toHaveLength(1);
    expect(expenses[0]).toMatchObject({ description: 'Dinner', amount_cents: 3000, paid_by: ann });
    expect(expenses[0].participants).toEqual([
      { person_id: ann, shares: 1, owes_cents: 1000 },
      { person_id: bob, shares: 2, owes_cents: 2000 },
    ]);
    expect(expenses[0].participants.some((p) => p.person_id === cy)).toBe(false);

    expect(texts(page.$('expenses-list'))[0]).toContain('Dinner');
    expect(texts(page.$('expenses-list'))[0]).toContain('30.00');
    expect(page.$('expense-description').value).toBe('');

    expect(page.$('balances-table').hidden).toBe(false);
    const rows = texts(page.$('balances-body'));
    expect(rows).toEqual(['Ann20.00', 'Bob-20.00', 'Cy0.00']);
    expect(texts(page.$('settlement-list'))).toEqual(['Bob pays Ann 20.00']);
    expect(page.$('settlement-empty').hidden).toBe(true);

    await deleteButtonOf(page.$('expenses-list').children[0]).dispatch('click');
    await waitFor(() => page.$('expenses-list').children.length === 0);
    expect(await apiGet('/api/expenses')).toEqual([]);
    expect(page.$('settlement-empty').hidden).toBe(false);
  });

  it('refuses an expense without participants or with a bad amount before sending it', async () => {
    const page = await loadPage();
    await addPerson(page, 'Ann');
    const ann = await personId('Ann');

    page.$('expense-description').value = 'Lunch';
    page.$('expense-amount').value = 'abc';
    page.$('expense-paid-by').value = String(ann);
    await submit(page, 'expense-form');
    expect(page.$('message').hidden).toBe(false);
    expect(page.$('message-text').textContent).toMatch(/Amount/);

    page.$('expense-amount').value = '5';
    await page.$('participants-none').dispatch('click');
    await submit(page, 'expense-form');
    expect(page.$('message').hidden).toBe(false);
    expect(page.$('message-text').textContent).toMatch(/participant/i);
    expect(await apiGet('/api/expenses')).toEqual([]);
  });

  it('adds and deletes payments', async () => {
    const page = await loadPage();
    await addPerson(page, 'Ann');
    await addPerson(page, 'Bob');
    const [ann, bob] = [await personId('Ann'), await personId('Bob')];

    page.$('payment-from').value = String(bob);
    page.$('payment-to').value = String(ann);
    page.$('payment-amount').value = '12,5';
    await submit(page, 'payment-form');
    expect(page.$('message').hidden).toBe(true);
    expect(await apiGet('/api/payments')).toEqual([{ id: 1, from: bob, to: ann, amount_cents: 1250 }]);
    expect(texts(page.$('payments-list'))[0]).toContain('Bob paid Ann 12.50');
    expect(texts(page.$('balances-body'))).toEqual(['Ann-12.50', 'Bob12.50']);
    expect(texts(page.$('settlement-list'))).toEqual(['Ann pays Bob 12.50']);

    // Paying oneself is refused by the server; its reason is shown.
    page.$('payment-from').value = String(ann);
    page.$('payment-to').value = String(ann);
    page.$('payment-amount').value = '1';
    await submit(page, 'payment-form');
    expect(page.$('message').hidden).toBe(false);
    expect(page.$('message-text').textContent.length).toBeGreaterThan(0);

    await deleteButtonOf(page.$('payments-list').children[0]).dispatch('click');
    await waitFor(() => page.$('payments-list').children.length === 0);
    expect(await apiGet('/api/payments')).toEqual([]);
  });

  it('shows text from users as text, never as HTML', async () => {
    const page = await loadPage();
    const evil = '<img src=x onerror=alert(1)>';
    await addPerson(page, evil);
    const id = await personId(evil);
    page.$('expense-description').value = '<script>alert(2)</script>';
    page.$('expense-amount').value = '1';
    page.$('expense-paid-by').value = String(id);
    await submit(page, 'expense-form');
    expect(page.$('message').hidden).toBe(true);

    const nameSpan = (page.$('people-list').children[0] as FakeElement).children[0] as FakeElement;
    expect(nameSpan.children).toHaveLength(1);
    expect(nameSpan.children[0]).toBeInstanceOf(FakeText);
    expect(nameSpan.textContent).toBe(evil);
    expect(texts(page.$('expenses-list'))[0]).toContain('<script>alert(2)</script>');

    // Every element the script made was created as an element, no handler attribute was set
    // and no HTML was written.
    expect(page.doc.htmlWrites).toBe(0);
    const all = [...page.doc.byId.values()].flatMap((e) => e.descendants());
    expect(all.some((e) => e.tagName === 'IMG' || e.tagName === 'SCRIPT')).toBe(false);
  });
});
