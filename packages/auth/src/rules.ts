// Account rules from the Register and NewPassword mockups. The UI (1.2b) reuses them for inline validation.

export const PASSWORD_MIN_LENGTH = 10;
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

export function nameProblem(name: string): 'NAME_LENGTH' | null {
  // Surrounding spaces do not count towards the minimum, but they are stored, so they count towards the maximum.
  return name.trim().length < NAME_MIN_LENGTH || name.length > NAME_MAX_LENGTH
    ? 'NAME_LENGTH'
    : null;
}
