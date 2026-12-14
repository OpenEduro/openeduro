// Browser-safe: the long-description editor (ADR 0035) imports this file.
import { safeHref } from '@openeduro/page-document/content';

/** "example.com/path" or "www.example.com": an address typed without its scheme. */
const BARE_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]|$)/i;

/**
 * The target of a link the creator typed into the editor's link field, or `null` when it is not one the stored
 * text may hold. An address without a scheme gets `https://`. The same allowlist as the page builder's links
 * (`safeHref`) decides the rest; the module checks the HTML again when it saves it.
 */
export function linkTarget(input: string): string | null {
  const value = input.trim();
  if (value === '') return null;
  return safeHref(BARE_HOST.test(value) ? `https://${value}` : value) ?? null;
}
