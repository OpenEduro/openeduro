// Browser-safe: the certificate's tab, the list of issued ones and the student's screens (mockups CertificateEditor,
// CertificatesIssued, StudentCertificate, CertificateVerify; ADR 0057) import this file, so it takes only rules and
// types from the module, which checks everything again. Messages live under `web.certificates`.
import type { CertificateDetail, SaveCertificateSettingsInput } from '@openeduro/certificates';
import {
  CERTIFICATE_NUMBER,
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
  needsFullName,
  normalizeNumber,
  type CertificateIssuing,
  type CertificateSettings,
  type CertificateTemplate,
} from '@openeduro/certificates/rules';
import { daysNumber, errorNamed } from './course-forms';
import { isStudentEmail } from './student-forms';

export const certificatePath = (courseId: string): string =>
  `/admin/courses/${courseId}/certificate`;
export const issuedPath = (courseId: string): string => `${certificatePath(courseId)}/issued`;
export const ISSUED_PAGE_SIZE = 20;

export type CertificateFieldError =
  | { key: 'required' | 'prefix' | 'months' | 'reason' | 'confirm' | 'email' | 'number' }
  | { key: 'notStudent' | 'wholeName' | 'confirmAnyway' }
  | { key: 'tooLong'; values: { max: number } }
  | { key: 'tooShort'; values: { min: number } };
export type CertificateFieldErrors<F extends string = string> = Partial<
  Record<F, CertificateFieldError>
>;

export const CERTIFICATE_NOTICES = [
  'conflict',
  'not-found',
  'not-enabled',
  'already-issued',
  'revoked',
  'unexpected',
] as const;
export type CertificateNotice = (typeof CERTIFICATE_NOTICES)[number];

/** What a refusal of the module tells the creator; `unexpected` for anything else. */
export function certificateNotice(error: unknown): CertificateNotice {
  const refusal = errorNamed(error, 'CertificateError');
  return CERTIFICATE_NOTICES.find((notice) => notice === refusal?.code) ?? 'unexpected';
}

function lengthError(text: string, min: number, max: number): CertificateFieldError | undefined {
  const { length } = text.trim();
  if (length === 0) return { key: 'required' };
  if (length < min) return { key: 'tooShort', values: { min } };
  return length > max ? { key: 'tooLong', values: { max } } : undefined;
}

/** Only the fields that have an error. */
function only<F extends string>(
  errors: Record<F, CertificateFieldError | undefined>,
): CertificateFieldErrors<F> {
  return Object.fromEntries(
    Object.entries(errors).filter(([, error]) => error !== undefined),
  ) as CertificateFieldErrors<F>;
}

// ---- The tab "Certyfikat" ------------------------------------------------------------------------------------------

export interface CertificateValues {
  enabled: boolean;
  template: CertificateTemplate;
  heading: string;
  issuer: string;
  signer: string;
  prefix: string;
  validity: 'always' | 'months';
  months: string;
  issuing: CertificateIssuing;
}

export function certificateValues(settings: CertificateSettings): CertificateValues {
  const { validMonths, ...rest } = settings;
  return {
    ...rest,
    validity: validMonths === null ? 'always' : 'months',
    months: validMonths === null ? '12' : String(validMonths),
  };
}

export function certificateErrors(
  values: CertificateValues,
): CertificateFieldErrors<'heading' | 'issuer' | 'signer' | 'prefix' | 'months'> {
  const months = daysNumber(values.months);
  return only({
    heading: lengthError(values.heading, 1, HEADING_MAX_LENGTH),
    issuer: lengthError(values.issuer, 1, ISSUER_MAX_LENGTH),
    signer: lengthError(values.signer, 1, SIGNER_MAX_LENGTH),
    prefix: PREFIX.test(values.prefix.trim()) ? undefined : { key: 'prefix' },
    months:
      values.validity === 'always' ||
      (values.months.trim() !== '' &&
        Number.isInteger(months) &&
        months >= VALID_MONTHS_MIN &&
        months <= VALID_MONTHS_MAX)
        ? undefined
        : { key: 'months' },
  });
}

export function certificatePayload(
  { validity, months, ...values }: CertificateValues,
  revision: number,
): SaveCertificateSettingsInput {
  return {
    ...values,
    revision,
    validMonths: validity === 'always' ? null : daysNumber(months),
  };
}

// ---- Issued certificates -------------------------------------------------------------------------------------------

export interface IssueValues {
  email: string;
  name: string;
  anyway: boolean;
}

export const personNameError = (name: string): CertificateFieldError | undefined =>
  lengthError(name, PERSON_NAME_MIN_LENGTH, PERSON_NAME_MAX_LENGTH);

/** The student types a whole name: what the account is called was not one (D3). */
export const wholeNameError = (name: string, email: string): CertificateFieldError | undefined =>
  personNameError(name) ?? (needsFullName(name, email) ? { key: 'wholeName' } : undefined);

/** `asked` is what the server asked for about this email: a name, or to confirm an unfinished course. */
export function issueErrors(
  values: IssueValues,
  asked: { name: boolean; anyway: boolean },
): CertificateFieldErrors<'email' | 'name' | 'anyway'> {
  const email = values.email.trim();
  return only({
    email: !email
      ? { key: 'required' }
      : isStudentEmail(email)
        ? undefined
        : ({ key: 'email' } as const),
    name: asked.name ? personNameError(values.name) : undefined,
    anyway: asked.anyway && !values.anyway ? { key: 'confirmAnyway' } : undefined,
  });
}

export interface RevokeValues {
  reason: string;
  note: string;
  understood: boolean;
}

export function revokeErrors(
  values: RevokeValues,
): CertificateFieldErrors<'reason' | 'note' | 'understood'> {
  return only({
    reason: REVOKE_REASONS.some((each) => each === values.reason) ? undefined : { key: 'reason' },
    note:
      values.reason === 'other'
        ? lengthError(values.note, REVOKE_NOTE_MIN_LENGTH, REVOKE_NOTE_MAX_LENGTH)
        : undefined,
    understood: values.understood ? undefined : { key: 'confirm' },
  });
}

// ---- The student's certificate and its verification ------------------------------------------------------------------

/** The course's tab "Certyfikat" in the student area, and a certificate's own page, which outlives the access. */
export const courseCertificatePath = (slug: string): string => `/learn/courses/${slug}/certificate`;
export const ownCertificatePath = (id: string): string => `/learn/certificates/${id}`;

/** Every `YYYY-MM-DD` as the noon of that day in UTC, to be shown in UTC: the day stays the platform's. */
export const dayDate = (day: string): Date => new Date(`${day}T12:00:00Z`);

/** Where anyone checks a certificate by its number (mockup CertificateVerify). */
export const VERIFY_PATH = '/c';
/** Numbers checked from one client per window (D7): they follow one another, so they can be tried one by one. */
export const VERIFICATIONS_PER_WINDOW = 30;

export const numberError = (number: string): CertificateFieldError | undefined => {
  if (!number.trim()) return { key: 'required' };
  return CERTIFICATE_NUMBER.test(normalizeNumber(number)) ? undefined : { key: 'number' };
};

/** LinkedIn's form "Add licence or certification" with the certificate's facts filled in. */
export function linkedInUrl(
  certificate: Pick<
    CertificateDetail,
    'courseTitle' | 'issuer' | 'issuedOn' | 'expiresOn' | 'number'
  >,
  verifyUrl: string,
): string {
  const [year = '', month = ''] = certificate.issuedOn.split('-');
  const [endYear = '', endMonth = ''] = certificate.expiresOn?.split('-') ?? [];
  const url = new URL('https://www.linkedin.com/profile/add');
  const facts = {
    startTask: 'CERTIFICATION_NAME',
    name: certificate.courseTitle,
    organizationName: certificate.issuer,
    issueYear: year,
    issueMonth: String(Number(month)),
    ...(endYear ? { expirationYear: endYear, expirationMonth: String(Number(endMonth)) } : {}),
    certUrl: verifyUrl,
    certId: certificate.number,
  };
  for (const [key, value] of Object.entries(facts)) url.searchParams.set(key, value);
  return url.toString();
}
