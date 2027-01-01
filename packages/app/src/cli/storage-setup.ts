// `pnpm storage:setup`: creates the S3_BUCKET if it is missing and lets browsers on the app's address and in the
// student areas upload to it and download from it (bucket CORS, ADR 0025, 0056). Run it once per bucket, and again when
// BETTER_AUTH_URL or PLATFORM_DOMAIN changes. S3_CORS_ORIGINS adds more addresses (comma-separated).
import { createS3Storage, storageConfigFromEnv } from '@openeduro/files';
import { uploadOrigins } from '../upload-origins';
import { loadRootEnv } from './load-env';

loadRootEnv();

try {
  const origins = uploadOrigins(process.env);
  const config = storageConfigFromEnv();
  await createS3Storage(config).prepareBucket(origins);
  console.log(`Bucket ${config.bucket} accepts uploads from ${origins.join(', ')}.`);
} catch (error) {
  // The message only; the full error may carry request details.
  console.error('Storage setup failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
}
