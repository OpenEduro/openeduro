// Account rules from the Register and NewPassword mockups. The UI (1.2b) reuses them for inline validation, so this
// file must stay free of server-only imports: browsers load it through `@openeduro/auth/rules`.

export const PASSWORD_MIN_LENGTH = 10;

/** Languages of the panel a user can choose (the app's shipped messages, ADR 0011). */
export const PANEL_LOCALES = ['pl', 'en'] as const;
export const PASSWORD_MAX_LENGTH = 128;
export const NAME_MIN_LENGTH = 2;
export const NAME_MAX_LENGTH = 80;

const HAS_LETTER = /\p{L}/u;
const HAS_DIGIT = /\d/;

export type PasswordProblem =
  'PASSWORD_TOO_SHORT' | 'PASSWORD_TOO_LONG' | 'PASSWORD_NEEDS_LETTER_AND_DIGIT';

export function passwordProblem(password: string): PasswordProblem | null {
  if (password.length < PASSWORD_MIN_LENGTH) return 'PASSWORD_TOO_SHORT';
  if (password.length > PASSWORD_MAX_LENGTH) return 'PASSWORD_TOO_LONG';
  if (!HAS_LETTER.test(password) || !HAS_DIGIT.test(password)) {
    return 'PASSWORD_NEEDS_LETTER_AND_DIGIT';
  }
  return null;
}

export type PasswordStrength = 0 | 1 | 2 | 3 | 4;

const UPPERCASE = /\p{Lu}/u;
const LOWERCASE = /\p{Ll}/u;
const SYMBOL = /[^\p{L}\p{N}]/u;

/**
 * The meter of the Register and NewPassword mockups: one point each for the minimum length, a letter with a digit,
 * mixed case and a symbol. Below the minimum length it is 0 ("too short") however varied the characters, unlike the
 * mockup, which rated "aB1!" as good. A hint for the user only; `passwordProblem` decides what is accepted.
 */
export function passwordStrength(password: string): PasswordStrength {
  if (password.length < PASSWORD_MIN_LENGTH) return 0;
  const points = [
    password.length >= PASSWORD_MIN_LENGTH,
    HAS_LETTER.test(password) && HAS_DIGIT.test(password),
    UPPERCASE.test(password) && LOWERCASE.test(password),
    SYMBOL.test(password),
  ].filter(Boolean).length;
  return points as PasswordStrength;
}

const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** The mockups' format check, so obvious typos are caught before sending; the server validates again. */
export function isEmailAddress(value: string): boolean {
  return EMAIL_FORMAT.test(value);
}

export function nameProblem(name: string): 'NAME_LENGTH' | null {
  // Surrounding spaces do not count towards the minimum, but they are stored, so they count towards the maximum.
  return name.trim().length < NAME_MIN_LENGTH || name.length > NAME_MAX_LENGTH
    ? 'NAME_LENGTH'
    : null;
}

// Platform (organization) rules from the Onboarding mockups (ADR 0014).

export const PLATFORM_NAME_MIN_LENGTH = 2;
export const PLATFORM_NAME_MAX_LENGTH = 60;
export const PLATFORM_ADDRESS_MIN_LENGTH = 3;
export const PLATFORM_ADDRESS_MAX_LENGTH = 32;

/** Lower-case letters, digits and hyphens, not at either end: a valid DNS label for the platform's subdomain. */
const PLATFORM_ADDRESS = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;

/** Subdomains the product itself uses or that would pass for it. */
export const RESERVED_PLATFORM_ADDRESSES: ReadonlySet<string> = new Set([
  'admin',
  'api',
  'app',
  'assets',
  'auth',
  'billing',
  'blog',
  'cdn',
  'dashboard',
  'docs',
  'help',
  'login',
  'mail',
  'openeduro',
  'register',
  'smtp',
  'static',
  'status',
  'support',
  'www',
]);

/** Control characters and text-direction overrides, which could disguise the name in the UI and in emails. */
const HIDDEN_CHARACTERS = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u;

export type PlatformNameProblem = 'PLATFORM_NAME_LENGTH' | 'PLATFORM_NAME_CHARACTERS';

export function platformNameProblem(name: string): PlatformNameProblem | null {
  if (name.trim().length < PLATFORM_NAME_MIN_LENGTH || name.length > PLATFORM_NAME_MAX_LENGTH) {
    return 'PLATFORM_NAME_LENGTH';
  }
  return HIDDEN_CHARACTERS.test(name) ? 'PLATFORM_NAME_CHARACTERS' : null;
}

export type PlatformAddressProblem = 'PLATFORM_ADDRESS_FORMAT' | 'PLATFORM_ADDRESS_RESERVED';

export function platformAddressProblem(address: string): PlatformAddressProblem | null {
  if (!PLATFORM_ADDRESS.test(address)) return 'PLATFORM_ADDRESS_FORMAT';
  return RESERVED_PLATFORM_ADDRESSES.has(address) ? 'PLATFORM_ADDRESS_RESERVED' : null;
}
