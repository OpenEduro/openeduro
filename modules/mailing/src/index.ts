export { mailingClientsFromEnv } from './clients';
export {
  checkMailing,
  connectMailing,
  disconnectMailing,
  getMailingSettings,
  isMailingConnected,
  type MailingInput,
  type MailingSettings,
} from './connection';
export {
  addTag,
  contactChanged,
  deleteStudentMailing,
  exportStudentMailing,
  handleMailingWebhook,
  hasTag,
  queueEveryone,
  removeTag,
  setContactFields,
} from './contacts';
export { MailingConnection, MailingContact } from './entity';
export { MailingError, type MailingErrorCode } from './errors';
export { mailingConnected, syncDue, tagsRead } from './events';
export { mailingModule } from './module';
export { ProviderError, openApi, type MailingApi, type MailingClients } from './provider';
export * from './rules';
export type { MailingDeps, MailingServices } from './services';
export { sendChanges } from './sync';
export type { TenantTransactions } from './transactions';
export { webhookContacts } from './webhook-body';
