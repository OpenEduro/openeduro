import { createS3Storage, type FileStorage } from './storage';

/**
 * Storage for tests: S3_* from the environment, or the SeaweedFS of docker compose. Tests write under their own
 * random tenants, so they never meet another test's files.
 */
export function testStorage(
  env: Record<string, string | undefined> = process.env,
  bucket = env.S3_BUCKET ?? 'openeduro',
): FileStorage {
  return createS3Storage({
    endpoint: env.S3_ENDPOINT ?? 'http://localhost:8333',
    region: env.S3_REGION ?? 'us-east-1',
    bucket,
    accessKeyId: env.S3_ACCESS_KEY_ID ?? 'openeduro',
    secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? 'openeduro-dev-secret',
    forcePathStyle: (env.S3_FORCE_PATH_STYLE ?? 'true') === 'true',
  });
}
