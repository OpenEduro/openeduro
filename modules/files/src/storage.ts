import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/** Where and how the browser sends a file or a part of it: the size and type are signed, so storage refuses others. */
export interface UploadTarget {
  method: 'PUT';
  url: string;
  headers: Record<string, string>;
}

export interface StoredPart {
  partNumber: number;
  size: number;
  etag: string;
}

export interface DownloadOptions {
  /** Offered as the name of the download. */
  fileName: string;
  contentType?: string;
  expiresInSeconds?: number;
}

/**
 * S3-compatible object storage (ADR 0003, 0025). Browsers upload and download with signed, short-lived URLs; the
 * credentials never leave the server.
 */
export interface FileStorage {
  presignPut(key: string, file: { size: number; contentType: string }): Promise<UploadTarget>;
  startMultipart(key: string, contentType: string): Promise<string>;
  presignPart(
    key: string,
    uploadId: string,
    partNumber: number,
    size: number,
  ): Promise<UploadTarget>;
  listParts(key: string, uploadId: string): Promise<StoredPart[]>;
  completeMultipart(
    key: string,
    uploadId: string,
    parts: readonly { partNumber: number; etag: string }[],
  ): Promise<void>;
  abortMultipart(key: string, uploadId: string): Promise<void>;
  /** Size and type of a stored object; null when there is none. */
  stat(key: string): Promise<{ size: number; contentType: string | undefined } | null>;
  /** The first `bytes` bytes of an object. */
  readStart(key: string, bytes: number): Promise<Uint8Array>;
  /** An object's bytes as a stream, or null when there is no such object. */
  read(key: string): Promise<ReadableStream<Uint8Array> | null>;
  presignGet(key: string, options: DownloadOptions): Promise<string>;
  /** Copies an object within the bucket, with its type. */
  copy(from: string, to: string): Promise<void>;
  remove(key: string): Promise<void>;
  removePrefix(prefix: string): Promise<void>;
  /** Creates the bucket if needed and lets browsers on `origins` upload and download (CORS): `pnpm storage:setup`. */
  prepareBucket(origins: readonly string[]): Promise<void>;
}

export interface StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

type Env = Record<string, string | undefined>;

/** Upload, part and download links live a quarter of an hour unless asked otherwise. */
const UPLOAD_URL_SECONDS = 15 * 60;
const DOWNLOAD_URL_SECONDS = 15 * 60;
const DELETE_BATCH = 1000;

export function storageConfigFromEnv(env: Env = process.env): StorageConfig {
  const required = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`${name} is not set (see .env.example)`);
    return value;
  };
  return {
    endpoint: required('S3_ENDPOINT'),
    region: env.S3_REGION || 'us-east-1',
    bucket: required('S3_BUCKET'),
    accessKeyId: required('S3_ACCESS_KEY_ID'),
    secretAccessKey: required('S3_SECRET_ACCESS_KEY'),
    forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true',
  };
}

/** `attachment` with the name in both forms browsers read (RFC 6266). */
function attachment(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

function isMissing(error: unknown): boolean {
  return error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404;
}

export function createS3Storage(config: StorageConfig): FileStorage {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    // Checksums computed by the SDK would be signed for an empty body; S3-compatible services then refuse uploads.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  const Bucket = config.bucket;

  async function signedUpload(
    sign: (options: { expiresIn: number; signableHeaders: Set<string> }) => Promise<string>,
    headers: Record<string, string>,
  ): Promise<UploadTarget> {
    const url = await sign({
      expiresIn: UPLOAD_URL_SECONDS,
      signableHeaders: new Set(Object.keys(headers)),
    });
    // The browser sets content-length itself from the body; it only has to send the type.
    const sent = Object.fromEntries(
      Object.entries(headers).filter(([name]) => name !== 'content-length'),
    );
    return { method: 'PUT', url, headers: sent };
  }

  return {
    presignPut(key, { size, contentType }) {
      return signedUpload(
        (options) =>
          getSignedUrl(
            client,
            new PutObjectCommand({
              Bucket,
              Key: key,
              ContentLength: size,
              ContentType: contentType,
            }),
            options,
          ),
        { 'content-length': String(size), 'content-type': contentType },
      );
    },
    async startMultipart(key, contentType) {
      const { UploadId } = await client.send(
        new CreateMultipartUploadCommand({ Bucket, Key: key, ContentType: contentType }),
      );
      if (!UploadId) throw new Error('Storage did not start a multipart upload');
      return UploadId;
    },
    presignPart(key, uploadId, partNumber, size) {
      return signedUpload(
        (options) =>
          getSignedUrl(
            client,
            new UploadPartCommand({
              Bucket,
              Key: key,
              UploadId: uploadId,
              PartNumber: partNumber,
              ContentLength: size,
            }),
            options,
          ),
        { 'content-length': String(size) },
      );
    },
    async listParts(key, uploadId) {
      const parts: StoredPart[] = [];
      let marker: string | undefined;
      do {
        const page = await client.send(
          new ListPartsCommand({ Bucket, Key: key, UploadId: uploadId, PartNumberMarker: marker }),
        );
        for (const part of page.Parts ?? []) {
          parts.push({
            partNumber: part.PartNumber ?? 0,
            size: part.Size ?? 0,
            etag: part.ETag ?? '',
          });
        }
        marker = page.IsTruncated ? page.NextPartNumberMarker : undefined;
      } while (marker);
      return parts;
    },
    async completeMultipart(key, uploadId, parts) {
      await client.send(
        new CompleteMultipartUploadCommand({
          Bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: {
            Parts: [...parts]
              .sort((a, b) => a.partNumber - b.partNumber)
              .map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })),
          },
        }),
      );
    },
    async abortMultipart(key, uploadId) {
      try {
        await client.send(
          new AbortMultipartUploadCommand({ Bucket, Key: key, UploadId: uploadId }),
        );
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    },
    async stat(key) {
      try {
        const head = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return { size: head.ContentLength ?? 0, contentType: head.ContentType };
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
    async readStart(key, bytes) {
      const object = await client.send(
        new GetObjectCommand({ Bucket, Key: key, Range: `bytes=0-${bytes - 1}` }),
      );
      return object.Body ? object.Body.transformToByteArray() : new Uint8Array();
    },
    async read(key) {
      try {
        const object = await client.send(new GetObjectCommand({ Bucket, Key: key }));
        return object.Body ? object.Body.transformToWebStream() : null;
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
    presignGet(key, { fileName, contentType, expiresInSeconds = DOWNLOAD_URL_SECONDS }) {
      return getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket,
          Key: key,
          // Always a download when opened directly: an image or document never renders on the storage's address.
          ResponseContentDisposition: attachment(fileName),
          ResponseContentType: contentType,
        }),
        { expiresIn: expiresInSeconds },
      );
    },
    async copy(from, to) {
      await client.send(
        new CopyObjectCommand({ Bucket, Key: to, CopySource: `${Bucket}/${from}` }),
      );
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
    async removePrefix(prefix) {
      let token: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({
            Bucket,
            Prefix: prefix,
            ContinuationToken: token,
            MaxKeys: DELETE_BATCH,
          }),
        );
        const objects = (page.Contents ?? []).flatMap((object) =>
          object.Key ? [{ Key: object.Key }] : [],
        );
        if (objects.length > 0) {
          await client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: objects } }));
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    },
    async prepareBucket(origins) {
      try {
        await client.send(new HeadBucketCommand({ Bucket }));
      } catch (error) {
        if (!isMissing(error)) throw error;
        await client.send(new CreateBucketCommand({ Bucket }));
      }
      await client.send(
        new PutBucketCorsCommand({
          Bucket,
          CORSConfiguration: {
            CORSRules: [
              {
                AllowedOrigins: [...origins],
                AllowedMethods: ['GET', 'HEAD', 'PUT'],
                AllowedHeaders: ['*'],
                // Multipart uploads read each part's ETag.
                ExposeHeaders: ['ETag'],
                MaxAgeSeconds: 3600,
              },
            ],
          },
        }),
      );
    },
  };
}
