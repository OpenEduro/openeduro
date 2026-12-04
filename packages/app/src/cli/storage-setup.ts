// `pnpm storage:setup`: creates the S3_BUCKET if it is missing and lets browsers on the app's address upload to it
// and download from it (bucket CORS, ADR 0025). Run it once per bucket, and again when BETTER_AUTH_URL changes.
// S3_CORS_ORIGINS adds more addresses (comma-separated), e.g. a second e2e server.
import { createS3Storage, storageConfigFromEnv } from '@openeduro/files';
import { loadRootEnv } from './load-env';

loadRootEnv();

try {
  const appUrl = process.env.BETTER_AUTH_URL;
  if (!appUrl) throw new Error('BETTER_AUTH_URL is not set (see .env.example)');
  const origins = [
    new URL(appUrl).origin,
    ...(process.env.S3_CORS_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean)
      .map((origin) => new URL(origin).origin),
  ];
  const config = storageConfigFromEnv();
  await createS3Storage(config).prepareBucket([...new Set(origins)]);
  console.log(`Bucket ${config.bucket} accepts uploads from ${origins.join(', ')}.`);
} catch (error) {
  // The message only; the full error may carry request details.
  console.error('Storage setup failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
}
