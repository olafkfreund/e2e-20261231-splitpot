import { HttpError } from './types.js';

export const MIN_AMOUNT_CENTS = 1;
export const MAX_AMOUNT_CENTS = 1_000_000_000;
export const MAX_NAME_LENGTH = 50;
export const MAX_DESCRIPTION_LENGTH = 100;
export const MIN_SHARES = 1;
export const MAX_SHARES = 1000;

export interface PersonInput {
  name: string;
}

export interface ParticipantInput {
  person_id: number;
  shares: number;
}

export interface ExpenseInput {
  description: string;
  paid_by: number;
  amount_cents: number;
  participants: ParticipantInput[];
}

export interface PaymentInput {
  from: number;
  to: number;
  amount_cents: number;
}

function invalid(detail: string): HttpError {
  return new HttpError(422, detail);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireObject(body: unknown): Record<string, unknown> {
  if (!isPlainObject(body)) {
    throw invalid('request body must be a JSON object');
  }
  return body;
}

function requireIntInRange(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw invalid(`${field} must be an integer`);
  }
  if (value < min || value > max) {
    throw invalid(`${field} must be from ${min} to ${max}`);
  }
  return value;
}

function requireId(value: unknown, field: string): number {
  return requireIntInRange(value, field, 1, Number.MAX_SAFE_INTEGER);
}

function requireAmount(value: unknown, field: string): number {
  return requireIntInRange(value, field, MIN_AMOUNT_CENTS, MAX_AMOUNT_CENTS);
}

function requireTrimmedText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string') {
    throw invalid(`${field} must be a string`);
  }
  const text = value.trim();
  // Count code points so that characters outside the BMP count as one.
  const length = Array.from(text).length;
  if (length < 1 || length > maxLength) {
    throw invalid(`${field} must have 1 to ${maxLength} characters`);
  }
  return text;
}

/** Validates the body of POST /api/people. Throws HttpError(422) when invalid. */
export function validatePersonInput(body: unknown): PersonInput {
  const obj = requireObject(body);
  return { name: requireTrimmedText(obj.name, 'name', MAX_NAME_LENGTH) };
}

/**
 * Validates the body of POST /api/expenses. Checks shape and ranges only;
 * whether the referenced people exist is checked against the state elsewhere.
 * Participants are returned sorted by rising person_id.
 */
export function validateExpenseInput(body: unknown): ExpenseInput {
  const obj = requireObject(body);
  const description = requireTrimmedText(obj.description, 'description', MAX_DESCRIPTION_LENGTH);
  const paid_by = requireId(obj.paid_by, 'paid_by');
  const amount_cents = requireAmount(obj.amount_cents, 'amount_cents');

  const rawParticipants = obj.participants;
  if (!Array.isArray(rawParticipants) || rawParticipants.length === 0) {
    throw invalid('participants must be a non-empty list');
  }

  const seen = new Set<number>();
  const participants: ParticipantInput[] = rawParticipants.map((raw, index) => {
    if (!isPlainObject(raw)) {
      throw invalid(`participants[${index}] must be an object`);
    }
    const person_id = requireId(raw.person_id, `participants[${index}].person_id`);
    const shares =
      raw.shares === undefined
        ? 1
        : requireIntInRange(raw.shares, `participants[${index}].shares`, MIN_SHARES, MAX_SHARES);
    if (seen.has(person_id)) {
      throw invalid(`person ${person_id} is listed twice in participants`);
    }
    seen.add(person_id);
    return { person_id, shares };
  });
  participants.sort((a, b) => a.person_id - b.person_id);

  return { description, paid_by, amount_cents, participants };
}

/**
 * Validates the body of POST /api/payments. Checks shape, ranges and that
 * from and to differ; whether the people exist is checked elsewhere.
 */
export function validatePaymentInput(body: unknown): PaymentInput {
  const obj = requireObject(body);
  const from = requireId(obj.from, 'from');
  const to = requireId(obj.to, 'to');
  const amount_cents = requireAmount(obj.amount_cents, 'amount_cents');
  if (from === to) {
    throw invalid('from and to must be two different people');
  }
  return { from, to, amount_cents };
}

/**
 * Parses an id from a URL path segment. Returns null when it is not a
 * positive decimal integer, so the caller can answer 404.
 */
export function parseId(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^[0-9]+$/.test(raw)) {
    return null;
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id < 1) {
    return null;
  }
  return id;
}
