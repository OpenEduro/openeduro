/** Parses an Accept-Language header into language tags, best first. */
function preferredLanguages(header: string): string[] {
  return header
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      const weight = q ? Number(q.slice(2)) : 1;
      // Clamp to the valid 0..1 range; malformed values (NaN) are dropped below.
      return { tag: tag.toLowerCase(), weight: Math.min(weight, 1), index };
    })
    .filter(({ tag, weight }) => tag !== '' && tag !== '*' && weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .map(({ tag }) => tag);
}

/**
 * The locale for a request (ADR 0011): the NEXT_LOCALE cookie if it names an available locale, else the best match
 * of Accept-Language (full tag, then primary language, then a regional variant of it), else the fallback.
 */
export function resolveLocale({
  cookie,
  acceptLanguage,
  available,
  fallback,
}: {
  cookie?: string | undefined;
  acceptLanguage?: string | undefined;
  available: readonly string[];
  fallback: string;
}): string {
  // Tags are case-insensitive ("pt-br" = "pt-BR"); the canonical spelling comes from `available`.
  const byLowerCase = new Map(available.map((locale) => [locale.toLowerCase(), locale]));
  const fromCookie = cookie ? byLowerCase.get(cookie.toLowerCase()) : undefined;
  if (fromCookie) return fromCookie;
  for (const tag of preferredLanguages(acceptLanguage ?? '')) {
    const primary = tag.split('-')[0] ?? tag;
    const match =
      byLowerCase.get(tag) ??
      byLowerCase.get(primary) ??
      available.find((locale) => locale.toLowerCase().startsWith(`${primary}-`));
    if (match) return match;
  }
  return fallback;
}
