import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION = 'v1';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const PLACEHOLDER = /dev-only|change-?me|example|e2e-only/i;

type Env = Record<string, string | undefined>;

/**
 * Seals secrets kept in the database (e.g. a creator's video provider keys, ADR 0024) with AES-256-GCM. A value is
 * bound to its `context` (e.g. `video-account:<tenant>:apiKey`): one copied to another row, field or platform does
 * not open.
 */
export interface SecretBox {
  seal(plaintext: string, context: string): string;
  open(sealed: string, context: string): string;
}

export function createSecretBox(key: Uint8Array): SecretBox {
  if (key.length !== KEY_BYTES) throw new Error(`The encryption key must be ${KEY_BYTES} bytes`);
  const secret = Buffer.from(key);
  return {
    seal(plaintext, context) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', secret, iv).setAAD(Buffer.from(context));
      const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const parts = [iv, cipher.getAuthTag(), body].map((part) => part.toString('base64url'));
      return [VERSION, ...parts].join('.');
    },
    open(sealed, context) {
      const [version, iv, tag, body, ...rest] = sealed.split('.');
      if (version !== VERSION || !iv || !tag || body === undefined || rest.length > 0) {
        throw new Error('Not a sealed value');
      }
      const nonce = Buffer.from(iv, 'base64url');
      const authTag = Buffer.from(tag, 'base64url');
      // A shortened tag would be easier to forge: only full-length nonces and tags are accepted.
      if (nonce.length !== IV_BYTES || authTag.length !== TAG_BYTES) {
        throw new Error('Not a sealed value');
      }
      const decipher = createDecipheriv('aes-256-gcm', secret, nonce, { authTagLength: TAG_BYTES })
        .setAAD(Buffer.from(context))
        .setAuthTag(authTag);
      return Buffer.concat([
        decipher.update(Buffer.from(body, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    },
  };
}

/** `ENCRYPTION_KEY`: 32 random bytes in base64 (`openssl rand -base64 32`). Production refuses the placeholder. */
export function secretBoxFromEnv(env: Env = process.env): SecretBox {
  const value = env.ENCRYPTION_KEY;
  if (!value) throw new Error('ENCRYPTION_KEY is not set (see .env.example)');
  const key = /^[A-Za-z0-9+/]+={0,2}$/.test(value) ? Buffer.from(value, 'base64') : Buffer.alloc(0);
  if (key.length !== KEY_BYTES) {
    throw new Error(
      `ENCRYPTION_KEY must be ${KEY_BYTES} bytes in base64 (openssl rand -base64 32)`,
    );
  }
  if (env.NODE_ENV === 'production' && PLACEHOLDER.test(key.toString('latin1'))) {
    throw new Error(
      'ENCRYPTION_KEY is the development placeholder; generate a real key for production',
    );
  }
  return createSecretBox(key);
}
