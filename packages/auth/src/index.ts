export {
  deletePlatformAccounts,
  listUserSessions,
  MAX_LISTED_SESSIONS,
  type ListedSession,
} from './account';
export {
  createAuth,
  isSafeRedirect,
  onePlatformPerInstallation,
  schemaOptions,
  signUpUntilPlatformExists,
  type Auth,
  type AuthConfig,
  type OrganizationPolicy,
  type SignUpPolicy,
  type StudentRecipient,
} from './auth';
export { type DeletionNotice } from './deletion-notice';
export { smtpSender, type EmailMessage, type EmailSender } from './email';
export { authEmail, type Locale } from './emails';
export { authConfigFromEnv } from './env';
export { migrateAuth } from './migrate';
export { type OwnerRecipient } from './owner-email';
export {
  NAME_MAX_LENGTH,
  NAME_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  PANEL_LOCALES,
  PASSWORD_MIN_LENGTH,
  isEmailAddress,
  nameProblem,
  passwordProblem,
  passwordStrength,
  platformAddressProblem,
  platformNameProblem,
  PLATFORM_ADDRESS_MAX_LENGTH,
  PLATFORM_ADDRESS_MIN_LENGTH,
  PLATFORM_NAME_MAX_LENGTH,
  PLATFORM_NAME_MIN_LENGTH,
  RESERVED_PLATFORM_ADDRESSES,
  type PlatformAddressProblem,
  type PlatformNameProblem,
  type PasswordProblem,
  type PasswordStrength,
} from './rules';
export { DEMO, seedDemo } from './seed';
export { tenantIdOf } from './tenant';
export {
  MAGIC_LINK_SECONDS,
  STUDENT_ROLE,
  type PlatformRef,
  type PlatformStudent,
  type StudentPageFilter,
  type StudentProfile,
} from './students';
