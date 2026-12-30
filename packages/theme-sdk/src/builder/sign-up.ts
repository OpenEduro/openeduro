import type { ReactNode } from 'react';

export interface SignUpValues {
  name: string;
  email: string;
  terms: boolean;
  marketing: boolean;
  /** The documents the form was shown with (ADR 0042). */
  legalKey: string;
}
export type SignUpField = 'name' | 'email' | 'terms';
export type SignUpError = 'required' | 'email' | 'maxLength' | 'terms';

export type SignUpAnswer =
  /** `confirm`: a link was emailed; `granted`: the product was given at once. */
  | { status: 'confirm' | 'granted' }
  | { errors: Partial<Record<SignUpField, SignUpError>> }
  /** A refusal of the whole form, by its name in `texts.notices`. */
  | { notice: string };

/**
 * The form of a page that gives a free product (ADR 0044): its texts in the page's language and the creator's
 * documents, read by the app each time the page is shown.
 */
export interface SignUpView {
  /** Said instead of the form while the product is not free or not available. */
  closed: string | null;
  /** The sentence to accept, with links to the documents; null when the creator set none. */
  agreement: ReactNode;
  marketing: string;
  legalKey: string;
  texts: {
    title: string;
    name: string;
    email: string;
    submit: string;
    errors: Record<SignUpError, string>;
    notices: Record<string, string>;
    unexpected: string;
    /** `{email}` in a text is the address typed. */
    done: Record<'confirm' | 'granted', { title: string; text: string }>;
  };
  /** Sends the form; without it (the editor, the preview) nothing is sent. */
  submit?: (values: SignUpValues) => Promise<SignUpAnswer>;
}
