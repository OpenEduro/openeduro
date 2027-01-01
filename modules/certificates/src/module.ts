import { defineModule } from '@openeduro/platform';
import {
  Certificate,
  CertificateCounter,
  CertificateTemplateSettings,
  CertificateWait,
} from './entity';
import { certificateDue, certificateIssued, certificateRevoked } from './events';
import { Migration20270101172916CertificatesInit } from './migrations/Migration20270101172916CertificatesInit';

/** Certificates of completed courses (PLAN Phase 5, ADR 0057). The app issues them, as it knows names and brands. */
export const certificatesModule = defineModule({
  id: 'certificates',
  version: '1.0.0',
  dependsOn: ['courses', 'enrolments'],
  entities: [CertificateTemplateSettings, CertificateCounter, Certificate, CertificateWait],
  migrations: [
    {
      name: 'Migration20270101172916CertificatesInit',
      class: Migration20270101172916CertificatesInit,
    },
  ],
  emits: [certificateIssued, certificateRevoked, certificateDue],
});
