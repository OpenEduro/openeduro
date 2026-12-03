// The "Usuń konto" form of mockup DataPrivacy (PLAN 1.7, ADR 0015). Messages live under `web.privacy.errors`.

export interface DeletionValues {
  /** The platform name, typed again to confirm. */
  confirmName: string;
  acknowledged: boolean;
}

export interface PrivacyFieldError {
  key: 'required' | 'nameMismatch' | 'acknowledge';
}

export type DeletionErrors = Partial<Record<keyof DeletionValues, PrivacyFieldError>>;

/** The name must match exactly (spaces around it aside), so a deletion is never one careless click. */
export function deletionErrors(values: DeletionValues, platformName: string): DeletionErrors {
  const name = values.confirmName.trim();
  return {
    ...(name === ''
      ? { confirmName: { key: 'required' } }
      : name === platformName.trim()
        ? {}
        : { confirmName: { key: 'nameMismatch' } }),
    ...(values.acknowledged ? {} : { acknowledged: { key: 'acknowledge' } }),
  };
}
