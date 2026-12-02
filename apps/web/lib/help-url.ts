const DEFAULT_HELP_URL = 'https://github.com/OpenEduro/openeduro#readme';

/** Where the topbar's help button points: `HELP_URL` (a hosted edition sets its own) or the project's README. */
export function helpUrl(): string {
  const url = new URL(process.env.HELP_URL || DEFAULT_HELP_URL);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('HELP_URL must be an http(s) URL');
  }
  return url.toString();
}
