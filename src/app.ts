import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Store } from './store.js';
import { HttpError } from './types.js';
import { parseId, validateExpenseInput, validatePaymentInput, validatePersonInput } from './validate.js';

export const CONTENT_SECURITY_POLICY = "default-src 'self'";
const MAX_BODY_SIZE = '100kb';

/** The public/ directory next to src/ and dist/. */
export const DEFAULT_PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

export interface AppOptions {
  /** Directory with index.html, app.js and style.css. */
  publicDir?: string;
}

/**
 * Parses the raw request body as JSON. Anything that is not valid JSON
 * (including an empty body) is refused with 422; the shape is checked by the
 * validators.
 */
function jsonBody(req: Request): unknown {
  const text: unknown = req.body;
  if (typeof text !== 'string' || text.trim() === '') {
    throw new HttpError(422, 'request body must be JSON');
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(422, 'request body is not valid JSON');
  }
}

function idParam(req: Request, kind: string): number {
  const raw = req.params.id;
  const id = parseId(raw);
  if (id === null) throw new HttpError(404, `${kind} ${String(raw)} not found`);
  return id;
}

function errorStatus(err: unknown): number {
  if (err instanceof HttpError) return err.status;
  if (typeof err === 'object' && err !== null) {
    const status = (err as { status?: unknown; statusCode?: unknown }).status ?? (err as { statusCode?: unknown }).statusCode;
    if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status < 500) return status;
  }
  return 500;
}

/** Builds the Express app: JSON API under /api, /health and the static page. */
export function createApp(store: Store, options: AppOptions = {}): express.Express {
  const publicDir = options.publicDir ?? DEFAULT_PUBLIC_DIR;
  const app = express();
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  const api = express.Router();
  // Read every body as text, whatever its Content-Type, and parse it ourselves
  // so that a body that is not JSON is answered with 422.
  api.use(express.text({ type: () => true, limit: MAX_BODY_SIZE }));
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  api.get('/people', (_req, res) => {
    res.json(store.listPeople());
  });
  api.post('/people', async (req, res) => {
    const person = await store.addPerson(validatePersonInput(jsonBody(req)));
    res.status(201).json(person);
  });
  api.delete('/people/:id', async (req, res) => {
    await store.deletePerson(idParam(req, 'person'));
    res.status(204).end();
  });

  api.get('/expenses', (_req, res) => {
    res.json(store.listExpenses());
  });
  api.post('/expenses', async (req, res) => {
    const expense = await store.addExpense(validateExpenseInput(jsonBody(req)));
    res.status(201).json(expense);
  });
  api.delete('/expenses/:id', async (req, res) => {
    await store.deleteExpense(idParam(req, 'expense'));
    res.status(204).end();
  });

  api.get('/payments', (_req, res) => {
    res.json(store.listPayments());
  });
  api.post('/payments', async (req, res) => {
    const payment = await store.addPayment(validatePaymentInput(jsonBody(req)));
    res.status(201).json(payment);
  });
  api.delete('/payments/:id', async (req, res) => {
    await store.deletePayment(idParam(req, 'payment'));
    res.status(204).end();
  });

  api.get('/balances', (_req, res) => {
    res.json(store.balances());
  });
  api.get('/settlement', (_req, res) => {
    res.json(store.settlement());
  });

  api.use((req, _res, next) => {
    next(new HttpError(404, `no API route for ${req.method} ${req.path}`));
  });
  app.use('/api', api);

  app.use(express.static(publicDir, { index: 'index.html' }));

  app.use((req, _res, next) => {
    next(new HttpError(404, `not found: ${req.method} ${req.path}`));
  });

  // Express recognises error handlers by their four parameters.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = errorStatus(err);
    let detail: string;
    if (err instanceof HttpError) {
      detail = err.detail;
    } else if (status === 413) {
      detail = 'request body is too large';
    } else if (status < 500 && err instanceof Error && err.message) {
      detail = err.message;
    } else {
      detail = 'internal server error';
      console.error(err);
    }
    if (res.headersSent) {
      res.end();
      return;
    }
    res.status(status).json({ detail });
  });

  return app;
}
