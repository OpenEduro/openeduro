const DEFAULT_HELP_URL = 'https://github.com/OpenEduro/openeduro#readme';

/**
 * Where the topbar's help button points: `HELP_URL` (a hosted edition sets its own) or the project's README. A
 * malformed or non-http(s) value falls back to the README with a warning, instead of breaking every panel page.
 */
export function helpUrl(): string {
  const configured = process.env.HELP_URL;
  if (!configured) return DEFAULT_HELP_URL;
  try {
    const url = new URL(configured);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.toString();
  } catch {
    // Reported below.
  }
  console.warn('HELP_URL is not an http(s) URL; the help button links to the README instead');
  return DEFAULT_HELP_URL;
}
