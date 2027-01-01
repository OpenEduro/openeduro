import { z } from 'zod';
import {
  CERTIFICATE_ISSUING,
  CERTIFICATE_TEMPLATES,
  HEADING_MAX_LENGTH,
  ISSUER_MAX_LENGTH,
  PERSON_NAME_MAX_LENGTH,
  PERSON_NAME_MIN_LENGTH,
  PREFIX,
  REVOKE_NOTE_MAX_LENGTH,
  REVOKE_NOTE_MIN_LENGTH,
  REVOKE_REASONS,
  SIGNER_MAX_LENGTH,
  VALID_MONTHS_MAX,
  VALID_MONTHS_MIN,
} from './rules';

/** One line of a certificate. */
const line = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(/^\P{Cc}*$/u);

export const SAVE_CERTIFICATE_SETTINGS_SCHEMA = z.object({
  /** The revision the form loaded; 0 before the first save. */
  revision: z.number().int().min(0),
  enabled: z.boolean(),
  template: z.enum(CERTIFICATE_TEMPLATES),
  heading: line(1, HEADING_MAX_LENGTH),
  issuer: line(1, ISSUER_MAX_LENGTH),
  signer: line(1, SIGNER_MAX_LENGTH),
  prefix: z.string().trim().regex(PREFIX),
  validMonths: z.number().int().min(VALID_MONTHS_MIN).max(VALID_MONTHS_MAX).nullable(),
  issuing: z.enum(CERTIFICATE_ISSUING),
});
export type SaveCertificateSettingsInput = z.input<typeof SAVE_CERTIFICATE_SETTINGS_SCHEMA>;

export const PERSON_NAME_SCHEMA = line(PERSON_NAME_MIN_LENGTH, PERSON_NAME_MAX_LENGTH);

export const ISSUE_SCHEMA = z.object({
  courseId: z.uuid(),
  userId: z.uuid(),
  name: PERSON_NAME_SCHEMA,
  /** The platform's brand colour, kept with the certificate. */
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  timeZone: z.string(),
  now: z.date().optional(),
});
export type IssueInput = z.input<typeof ISSUE_SCHEMA>;

export const REVOKE_SCHEMA = z
  .object({
    certificateId: z.uuid(),
    reason: z.enum(REVOKE_REASONS),
    note: z.string().trim().max(REVOKE_NOTE_MAX_LENGTH),
    now: z.date().optional(),
  })
  .refine(({ reason, note }) => reason !== 'other' || note.length >= REVOKE_NOTE_MIN_LENGTH, {
    path: ['note'],
  });
export type RevokeInput = z.input<typeof REVOKE_SCHEMA>;
