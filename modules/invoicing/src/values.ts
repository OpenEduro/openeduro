/** The value of `values` that equals `value`, typed as one of them; null for anything else (e.g. a column's text). */
export function oneOf<T extends string>(
  values: readonly T[],
  value: string | null | undefined,
): T | null {
  return values.find((each) => each === value) ?? null;
}
