export {
  confirmHeldConsents,
  deleteStudentConsents,
  exportConsents,
  holdConsents,
  marketingConsents,
  marketingUserIds,
  orderConsents,
  recordConsents,
  withdrawMarketing,
  type ConsentView,
  type GivenConsents,
} from './consents';
export { Consent, LegalLinks } from './entity';
export { marketingChanged } from './events';
export { getLegalLinks, saveLegalLinks } from './links';
export { consentsModule } from './module';
export * from './rules';
