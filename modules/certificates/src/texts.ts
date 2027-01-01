import type { CourseLanguage } from '@openeduro/courses/rules';
import { createTranslator } from 'use-intl/core';
import en from './messages/en.json' with { type: 'json' };
import pl from './messages/pl.json' with { type: 'json' };

const MESSAGES = { pl, en } as const;
const INTL_LOCALE: Record<CourseLanguage, string> = { pl: 'pl-PL', en: 'en-GB' };

/** What a certificate says: the same words on the screen and in the PDF. */
export interface CertificateContent {
  language: CourseLanguage;
  name: string;
  heading: string;
  courseTitle: string;
  issuer: string;
  signer: string;
  number: string;
  /** `YYYY-MM-DD`. */
  issuedOn: string;
  expiresOn: string | null;
  /** The whole address of its verification page. */
  verifyUrl: string;
}

export interface CertificateTexts {
  kind: string;
  heading: string;
  awarded: string;
  name: string;
  completed: string;
  issuedBy: string;
  number: string;
  validity: string;
  verify: string;
  qr: string;
  disclaimer: string;
}

/** The certificate's lines in the course's language, whatever language the reader's screens are in (D4). */
export function certificateTexts(content: CertificateContent): CertificateTexts {
  const { language, expiresOn } = content;
  const t = createTranslator({ locale: language, messages: MESSAGES[language] });
  const date = (day: string) =>
    new Intl.DateTimeFormat(INTL_LOCALE[language], { dateStyle: 'long', timeZone: 'UTC' }).format(
      new Date(`${day}T00:00:00Z`),
    );
  return {
    kind: t('kind'),
    heading: content.heading,
    awarded: t('awarded'),
    name: content.name,
    completed: t('completed', { course: content.courseTitle, date: date(content.issuedOn) }),
    issuedBy: t('issuedBy', { issuer: content.issuer, signer: content.signer }),
    number: t('number', { number: content.number }),
    validity: expiresOn === null ? t('validAlways') : t('validUntil', { date: date(expiresOn) }),
    verify: t('verify', { address: content.verifyUrl.replace(/^https?:\/\//, '') }),
    qr: t('qr'),
    disclaimer: t('disclaimer'),
  };
}
