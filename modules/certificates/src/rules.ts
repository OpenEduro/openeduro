import { searchKey } from '@openeduro/courses/rules';

/*
 * What a certificate looks like and how it is numbered (mockups CertificateEditor and CertificateVerify, ADR 0057).
 * Shared with the browser.
 */

export const CERTIFICATE_TEMPLATES = ['classic', 'minimal', 'warm'] as const;
export type CertificateTemplate = (typeof CERTIFICATE_TEMPLATES)[number];

/** The colours of a template: the same on the screen and in the PDF. */
export interface CertificateLook {
  /** The bar across the top; null without one. */
  bar: string | null;
  /** The frame inside the edge; null without one. */
  frame: string | null;
  paper: string;
  heading: string;
  ink: string;
  quiet: string;
}

const INK = '#0F172A';

/** A light brand colour would not be read as text, so only the bar takes it. */
export function certificateLook(
  template: CertificateTemplate,
  brandColor: string,
): CertificateLook {
  const plain = {
    bar: null,
    frame: null,
    paper: '#FFFFFF',
    heading: INK,
    ink: INK,
    quiet: '#475569',
  };
  if (template === 'classic') return { ...plain, bar: brandColor };
  if (template === 'warm') {
    return { ...plain, frame: '#C2410C', paper: '#FFF7ED', heading: '#C2410C' };
  }
  return plain;
}

/** By itself once the course is completed, or only when the creator issues it (D1). */
export const CERTIFICATE_ISSUING = ['auto', 'manual'] as const;
export type CertificateIssuing = (typeof CERTIFICATE_ISSUING)[number];

export const HEADING_MAX_LENGTH = 60;
export const ISSUER_MAX_LENGTH = 80;
export const SIGNER_MAX_LENGTH = 80;
export const PREFIX_MIN_LENGTH = 2;
export const PREFIX_MAX_LENGTH = 12;
export const VALID_MONTHS_MIN = 1;
export const VALID_MONTHS_MAX = 120;
export const PERSON_NAME_MIN_LENGTH = 2;
export const PERSON_NAME_MAX_LENGTH = 100;

/** Capital letters, digits and dashes, none of them at an end. */
export const PREFIX = /^[A-Z0-9](?:[A-Z0-9-]{0,10}[A-Z0-9])$/;
export const CERTIFICATE_NUMBER = /^[A-Z0-9](?:[A-Z0-9-]{0,10}[A-Z0-9])-\d{4}-\d{6,}$/;

/** What a course's certificates look like and when they are issued. */
export interface CertificateSettings {
  enabled: boolean;
  template: CertificateTemplate;
  heading: string;
  issuer: string;
  signer: string;
  prefix: string;
  /** Null without an end. */
  validMonths: number | null;
  issuing: CertificateIssuing;
}

/** What a course's form starts with before anything was saved. */
export function defaultCertificate({
  title,
  issuer,
  signer,
}: {
  title: string;
  issuer: string;
  signer: string;
}): CertificateSettings {
  const cut = (text: string, max: number) => text.trim().slice(0, max).trim();
  return {
    enabled: false,
    template: 'classic',
    heading: cut(title, HEADING_MAX_LENGTH),
    issuer: cut(issuer, ISSUER_MAX_LENGTH),
    signer: cut(signer, SIGNER_MAX_LENGTH),
    prefix: suggestedPrefix(title),
    validMonths: null,
    issuing: 'auto',
  };
}

export const REVOKE_REASONS = ['error', 'refund', 'fraud', 'other'] as const;
export type RevokeReason = (typeof REVOKE_REASONS)[number];
export const REVOKE_NOTE_MIN_LENGTH = 5;
export const REVOKE_NOTE_MAX_LENGTH = 300;

/** `PSP-2027-000001`: the numbers of a prefix start again each year. */
export function certificateNumber(prefix: string, year: string, sequence: number): string {
  return `${prefix}-${year}-${String(sequence).padStart(6, '0')}`;
}

/** A number as somebody typed it: spaces, small letters and other dashes are forgiven. */
export function normalizeNumber(text: string): string {
  return text
    .replace(/\s+/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .toUpperCase();
}

/** A prefix from the course's title: the first letters of its words, "Pewność siebie w pracy" → `PSP`. */
export function suggestedPrefix(title: string): string {
  const words = searchKey(title)
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
  const long = words.filter((word) => word.length > 1);
  const initials = (long.length > 1 ? long : words).map((word) => word[0]).join('');
  if (initials.length >= PREFIX_MIN_LENGTH) return initials.slice(0, 4);
  const [first = ''] = words;
  return first.length >= PREFIX_MIN_LENGTH ? first.slice(0, 3) : 'CERT';
}

/**
 * Whether the name of an account cannot stand on a certificate without asking: an account made from an email alone is
 * called by the start of its address (ADR 0028), and one word is rarely a whole name (D3).
 */
export function needsFullName(name: string, email: string): boolean {
  const typed = name.trim();
  const fromEmail = email.split('@')[0] ?? '';
  return typed.toLowerCase() === fromEmail.toLowerCase() || !/\S\s+\S/.test(typed);
}

/** The same day some months later, or the last one of a shorter month: `2027-01-31` + 1 → `2027-02-28`. */
export function addMonths(day: string, months: number): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(date, last)))
    .toISOString()
    .slice(0, 10);
}

export type CertificateStatus = 'valid' | 'revoked' | 'expired';

/** `today` is a date in the platform's time zone; a certificate is valid through its last day. */
export function certificateStatus(
  { revokedAt, expiresOn }: { revokedAt: Date | null; expiresOn: string | null },
  today: string,
): CertificateStatus {
  if (revokedAt) return 'revoked';
  return expiresOn !== null && today > expiresOn ? 'expired' : 'valid';
}

/**
 * "Marta Wiśniewska" → "M. W.": what somebody who only knows a number gets to see. Numbers follow one another, so a
 * name would let anyone list a platform's students (D7).
 */
export function initialsOf(name: string): string {
  return name
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((word) => `${[...word][0]?.toUpperCase() ?? ''}.`)
    .join(' ');
}

/** Where anyone checks a certificate, by the code of its link. */
export const verifyPath = (code: string): string => `/c/${code}`;
