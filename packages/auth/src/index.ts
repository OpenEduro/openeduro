export { createAuth, isSafeRedirect, schemaOptions, type Auth, type AuthConfig } from './auth';
export { smtpSender, type EmailMessage, type EmailSender } from './email';
export { authEmail, type Locale } from './emails';
export { authConfigFromEnv } from './env';
export { migrateAuth } from './migrate';
export {
  NAME_MAX_LENGTH,
  NAME_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  isEmailAddress,
  nameProblem,
  passwordProblem,
  passwordStrength,
  type PasswordProblem,
  type PasswordStrength,
} from './rules';
export { DEMO, seedDemo } from './seed';
export { tenantIdOf } from './tenant';
