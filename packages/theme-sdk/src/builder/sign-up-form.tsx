'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { SignUpAnswer, SignUpField, SignUpView } from './sign-up';

const FIELDS = ['name', 'email', 'terms'] as const satisfies readonly SignUpField[];

/** Shows an error under its field, tied to it for screen readers. */
function FieldError({ id, text }: { id: string; text: string | undefined }) {
  return text ? (
    <p id={id} className="oe-sign-up-error">
      {text}
    </p>
  ) : null;
}

/**
 * The only interactive block of a public page (ADR 0044): plain elements in the page's own look, no interface library
 * and no messages, so only pages with a form load this code. The server checks every field.
 */
export function SignUpForm({ id, label, view }: { id: string; label: string; view: SignUpView }) {
  const { texts, submit } = view;
  const [values, setValues] = useState({ name: '', email: '', terms: false, marketing: false });
  const [answer, setAnswer] = useState<SignUpAnswer | null>(null);
  const [sending, setSending] = useState(false);
  const pending = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const done = useRef<HTMLParagraphElement>(null);
  // Only an answer moves the focus, not an error that goes away while the visitor types.
  const answered = useRef(false);
  const errors = answer && 'errors' in answer ? answer.errors : {};

  useEffect(() => {
    if (!answer || !answered.current) return;
    answered.current = false;
    // The form is gone once sent, and an error is under its field: the focus moves there.
    if ('status' in answer) done.current?.focus();
    else if ('errors' in answer) {
      const first = FIELDS.find((field) => answer.errors[field]);
      form.current?.querySelector<HTMLElement>(`[data-oe-sign-up="${first}"]`)?.focus();
    }
  }, [answer]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!submit || pending.current) return;
    pending.current = true;
    setSending(true);
    const result = await submit({ ...values, legalKey: view.legalKey }).catch(() => null);
    pending.current = false;
    setSending(false);
    answered.current = true;
    setAnswer(result ?? { notice: 'unexpected' });
    // Other documents than those ticked: the page shows the new ones, to accept again.
    if (result && 'notice' in result && result.notice === 'legalChanged') {
      setValues((current) => ({ ...current, terms: false }));
    }
  }

  function change(field: keyof typeof values, value: string | boolean) {
    setValues((current) => ({ ...current, [field]: value }));
    setAnswer((current) => {
      if (!current || !('errors' in current)) return current;
      return { errors: { ...current.errors, [field]: undefined } };
    });
  }

  const errorId = (field: SignUpField) => `${id}-${field}-error`;
  const described = (field: SignUpField) =>
    errors[field] ? ({ 'aria-invalid': true, 'aria-describedby': errorId(field) } as const) : {};
  const errorText = (field: SignUpField) => {
    const error = errors[field];
    return error ? texts.errors[error] : undefined;
  };

  if (answer && 'status' in answer) {
    const { title, text } = texts.done[answer.status];
    return (
      <div role="status">
        <p ref={done} tabIndex={-1} className="oe-sign-up-title">
          {title}
        </p>
        <p>{text.replace('{email}', () => values.email.trim())}</p>
      </div>
    );
  }
  const input = (field: 'name' | 'email', type: string, autoComplete: string) => (
    <div className="oe-sign-up-field">
      <label htmlFor={`${id}-${field}`}>
        {texts[field]} <span aria-hidden="true">*</span>
      </label>
      <input
        id={`${id}-${field}`}
        data-oe-sign-up={field}
        type={type}
        required
        autoComplete={autoComplete}
        value={values[field]}
        onChange={(event) => change(field, event.target.value)}
        {...described(field)}
      />
      <FieldError id={errorId(field)} text={errorText(field)} />
    </div>
  );
  const box = (field: 'terms' | 'marketing', text: ReactNode, required: boolean) => (
    <div className="oe-sign-up-field">
      <div className="oe-sign-up-box">
        <input
          id={`${id}-${field}`}
          data-oe-sign-up={field}
          type="checkbox"
          required={required}
          checked={values[field]}
          onChange={(event) => change(field, event.target.checked)}
          {...(field === 'terms' ? described('terms') : {})}
        />
        <label htmlFor={`${id}-${field}`}>
          {text}
          {required ? <span aria-hidden="true"> *</span> : null}
        </label>
      </div>
      {field === 'terms' ? <FieldError id={errorId('terms')} text={errorText('terms')} /> : null}
    </div>
  );
  return (
    <form ref={form} noValidate aria-label={texts.title} aria-busy={sending} onSubmit={send}>
      {answer && 'notice' in answer ? (
        <p role="alert" className="oe-sign-up-error">
          {texts.notices[answer.notice] ?? texts.unexpected}
        </p>
      ) : null}
      {input('name', 'text', 'name')}
      {input('email', 'email', 'email')}
      {view.agreement ? box('terms', view.agreement, true) : null}
      {box('marketing', view.marketing, false)}
      <button type="submit" className="oe-button">
        {label || texts.submit}
      </button>
    </form>
  );
}
