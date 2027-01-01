// Browser-safe: the public booking page imports this file. The booking module checks everything again (BOOK_SCHEMA).
import {
  ANSWER_MAX,
  CLIENT_NAME_MAX,
  CLIENT_NAME_MIN,
  type MeetingPlace,
} from '@openeduro/booking/rules';
import { z } from 'zod';
import type { BookingNotice } from './booking-forms';

// Mockup BookingPage (PLAN Phase 5, ADR 0058): what a client fills in to book a time. Messages live under `web.booking`.

export interface BookValues {
  typeId: string;
  /** The chosen moment, ISO 8601; empty until a time is chosen. */
  start: string;
  name: string;
  email: string;
  answer: string;
  /** "Akceptuję zasady: odwołanie bez opłat do …". */
  rules: boolean;
  /** The creator's documents, asked for with a free meeting; the payment page asks for a paid one's (ADR 0042). */
  terms: boolean;
  marketing: boolean;
}
export type BookField = Exclude<keyof BookValues, 'typeId' | 'marketing'>;
export type BookErrorKey =
  'required' | 'email' | 'minLength' | 'maxLength' | 'start' | 'rules' | 'terms';
export type BookErrors = Partial<
  Record<BookField, { key: BookErrorKey; values?: Record<string, number> }>
>;

const EMAIL = z.email().max(254);

export function bookErrors(values: BookValues, { legal }: { legal: boolean }): BookErrors {
  const errors: BookErrors = {};
  if (!values.start) errors.start = { key: 'start' };
  const name = values.name.trim();
  if (name === '') errors.name = { key: 'required' };
  else if (name.length < CLIENT_NAME_MIN) {
    errors.name = { key: 'minLength', values: { min: CLIENT_NAME_MIN } };
  } else if (name.length > CLIENT_NAME_MAX) {
    errors.name = { key: 'maxLength', values: { max: CLIENT_NAME_MAX } };
  }
  const email = values.email.trim();
  if (email === '') errors.email = { key: 'required' };
  else if (!EMAIL.safeParse(email).success) errors.email = { key: 'email' };
  if (values.answer.trim().length > ANSWER_MAX) {
    errors.answer = { key: 'maxLength', values: { max: ANSWER_MAX } };
  }
  if (!values.rules) errors.rules = { key: 'rules' };
  if (legal && !values.terms) errors.terms = { key: 'terms' };
  return errors;
}

/** A meeting type as its page offers it. */
export interface OfferedType {
  id: string;
  name: string;
  slug: string;
  minutes: number;
  /** Formatted, or null for a free one. */
  price: string | null;
  /** The amount and the currency, sent back so that nobody books at a price they did not see. */
  priceKey: string;
  place: MeetingPlace;
  cancelHours: number;
  question: string;
  /** Meetings left in the visitor's packages for it: it is then booked from them. */
  left: number;
}

export type BookResult =
  /** Certain at once. */
  | { ok: true; status: 'booked' }
  /** The link in the email makes it certain. */
  | { ok: true; status: 'email' }
  /** The time is held: on to the payment. */
  | { ok: true; status: 'pay'; path: string }
  | { ok: false; fields: BookErrors }
  | { ok: false; notice: BookingNotice | 'legalChanged' | 'tooManyTries' | 'notReady' };
