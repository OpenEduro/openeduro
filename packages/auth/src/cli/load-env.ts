/** Loads the repository's root `.env` if it exists; variables already in the environment win. */
export function loadRootEnv(): void {
  try {
    process.loadEnvFile(new URL('../../../../.env', import.meta.url));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}
