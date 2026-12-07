import { randomUUID } from 'node:crypto';
import type { InferEntity } from '@mikro-orm/core';
import type { EventBus, TenantContext, UsageGate } from '@openeduro/platform';
import { z } from 'zod';
import { StoredFile } from './entity';
import { FileError, assertFileId } from './errors';
import { fileDiscarded } from './events';
import { inspectImage } from './image';
import {
  FILE_PURPOSES,
  FILE_RULES,
  IMAGE_MAX_AREA,
  IMAGE_MAX_PIXELS,
  LOGO_MIN_PIXELS,
  cleanFileName,
  fileTypeFor,
  multipartPartBytes,
  multipartPartCount,
  type FilePurpose,
  type FileStatus,
  type ImagePurpose,
} from './rules';
import type { FileStorage, StoredPart, UploadTarget } from './storage';

export interface FileSummary {
  id: string;
  purpose: FilePurpose;
  name: string;
  size: number;
  contentType: string;
  status: FileStatus;
  width: number | null;
  height: number | null;
  createdAt: Date;
}

/** A small file goes in one request; a large one in parts that are signed one by one and can resume. */
export type UploadPlan =
  | { fileId: string; method: 'single'; target: UploadTarget }
  | { fileId: string; method: 'multipart' };

/** A refused upload (e.g. a logo that is not a safe image) is deleted, so the caller's transaction must commit. */
export type CompletedUpload = { ok: true; file: FileSummary } | { ok: false; code: 'invalid-file' };

type FileRow = InferEntity<typeof StoredFile>;

const UPLOAD_SCHEMA = z.object({
  purpose: z.enum(FILE_PURPOSES),
  name: z.string().max(1000),
  size: z.number().int(),
});
export type UploadRequest = z.input<typeof UPLOAD_SCHEMA>;

/** S3 allows parts 1–10 000, each at most 5 GiB. */
const PART_SCHEMA = z.object({
  partNumber: z.number().int().min(1).max(10_000),
  size: z
    .number()
    .int()
    .min(1)
    .max(5 * 1024 * 1024 * 1024),
});
const PARTS_SCHEMA = z
  .array(z.object({ partNumber: z.number().int().min(1).max(10_000), etag: z.string().min(1) }))
  .min(1)
  .max(10_000)
  .refine((parts) => new Set(parts.map((part) => part.partNumber)).size === parts.length);

/** Where a file lives in storage. Only ids: a creator's file name never becomes part of a key. */
export function fileKey(tenantId: string, purpose: string, id: string): string {
  return `tenants/${tenantId}/${purpose}/${id}`;
}

function summary(file: FileRow): FileSummary {
  return {
    id: file.id,
    purpose: file.purpose as FilePurpose,
    name: file.name,
    size: file.size,
    contentType: file.contentType,
    status: file.status as FileStatus,
    width: file.width ?? null,
    height: file.height ?? null,
    createdAt: file.createdAt,
  };
}

async function requireFile({ em }: TenantContext, id: string): Promise<FileRow> {
  assertFileId(id);
  const file = await em.findOne(StoredFile, { id });
  if (!file) throw new FileError('not-found');
  return file;
}

async function requirePending(context: TenantContext, id: string): Promise<FileRow> {
  const file = await requireFile(context, id);
  if (file.status !== 'pending') throw new FileError('not-pending');
  return file;
}

const keyOf = (file: FileRow) => fileKey(file.tenantId, file.purpose, file.id);
/**
 * Where a single upload lands. The checked file is copied to its own key, so the upload's link, still valid for a
 * while, can never change a file that was already checked (e.g. a logo).
 */
const uploadKeyOf = (file: FileRow) => `${keyOf(file)}.upload`;

/**
 * Starts an upload: checks the name, type and size against the purpose (ADR 0025), asks the usage gate for the
 * bytes (ADR 0018), and records the file as pending. The browser then sends it straight to storage.
 */
export async function startUpload(
  context: TenantContext,
  storage: FileStorage,
  usage: UsageGate,
  input: UploadRequest,
): Promise<UploadPlan> {
  const { purpose, name: given, size } = UPLOAD_SCHEMA.parse(input);
  const name = cleanFileName(given);
  const type = name ? fileTypeFor(purpose, name) : null;
  if (!type) throw new FileError('invalid-type');
  const rule = FILE_RULES[purpose];
  if (size < 1 || size > rule.maxBytes) throw new FileError('too-large');
  await usage.assertCanCreate(context, 'file', size);

  const id = randomUUID();
  const key = fileKey(context.tenantId, purpose, id);
  const uploadId = rule.multipart ? await storage.startMultipart(key, type.contentType) : null;
  const uploadKey = `${key}.upload`;
  context.em.create(StoredFile, {
    id,
    tenantId: context.tenantId,
    purpose,
    name,
    contentType: type.contentType,
    size,
    status: 'pending',
    uploadId,
    width: null,
    height: null,
  });
  await context.em.flush();
  if (rule.multipart) return { fileId: id, method: 'multipart' };
  return {
    fileId: id,
    method: 'single',
    target: await storage.presignPut(uploadKey, { size, contentType: type.contentType }),
  };
}

async function requireMultipart(context: TenantContext, id: string) {
  const file = await requirePending(context, id);
  if (!file.uploadId) throw new FileError('not-pending');
  return { file, uploadId: file.uploadId };
}

/** Signs one part of a multipart upload, for its fixed size (`multipartPartSize`, the last part the rest). */
export async function signUploadPart(
  context: TenantContext,
  storage: FileStorage,
  fileId: string,
  part: { partNumber: number; size: number },
): Promise<UploadTarget> {
  const { partNumber, size } = PART_SCHEMA.parse(part);
  const { file, uploadId } = await requireMultipart(context, fileId);
  if (multipartPartBytes(file.size, partNumber) !== size) throw new FileError('invalid-part');
  return storage.presignPart(keyOf(file), uploadId, partNumber, size);
}

/** The parts storage already has, so an interrupted upload resumes where it stopped. */
export async function listUploadParts(
  context: TenantContext,
  storage: FileStorage,
  fileId: string,
): Promise<StoredPart[]> {
  const { file, uploadId } = await requireMultipart(context, fileId);
  return storage.listParts(keyOf(file), uploadId);
}

async function refuse(context: TenantContext, storage: FileStorage, file: FileRow) {
  await storage.remove(keyOf(file));
  await storage.remove(uploadKeyOf(file));
  context.em.remove(file);
  await context.em.flush();
  return { ok: false, code: 'invalid-file' } as const;
}

/** An image's size is in its first bytes; a JPEG's frame can follow large EXIF and colour profile segments. */
const IMAGE_HEADER_BYTES = 1024 * 1024;

/** A logo is at least 256 px a side; a page's or lesson's image at most 20,000 px a side and 50 million pixels. */
const fitsPurpose = (purpose: string, { width, height }: { width: number; height: number }) =>
  purpose === 'logo'
    ? Math.min(width, height) >= LOGO_MIN_PIXELS
    : Math.max(width, height) <= IMAGE_MAX_PIXELS && width * height <= IMAGE_MAX_AREA;

const IMAGE_PURPOSES: readonly string[] = ['image', 'lesson-image'] satisfies ImagePurpose[];

/**
 * Completes an upload: joins the parts of a multipart upload, checks that storage has the announced size and, for a
 * logo, that it is a PNG or a safe SVG of at least 256×256 px; for a page's or lesson's image, a JPEG, PNG or WebP of
 * at most 20,000 px a side. Images keep their size. A refused file is deleted.
 */
export async function completeUpload(
  context: TenantContext,
  storage: FileStorage,
  fileId: string,
  parts?: readonly { partNumber: number; etag: string }[],
): Promise<CompletedUpload> {
  const file = await requirePending(context, fileId);
  const key = keyOf(file);
  if (file.uploadId) {
    if (parts !== undefined && !PARTS_SCHEMA.safeParse(parts).success) {
      throw new FileError('not-uploaded');
    }
    if (!(await joinParts(storage, key, file.uploadId, file.size))) {
      throw new FileError('not-uploaded');
    }
    file.uploadId = null;
  }
  // A single upload is checked where it landed, and copied to the file's key only once it passed.
  const multipart = FILE_RULES[file.purpose as FilePurpose].multipart;
  const checkedKey = multipart ? key : uploadKeyOf(file);
  const stored = await storage.stat(checkedKey);
  if (!stored) throw new FileError('not-uploaded');
  if (stored.size !== file.size) return refuse(context, storage, file);
  if (file.purpose === 'logo' || IMAGE_PURPOSES.includes(file.purpose)) {
    // A logo may be an SVG, checked for scripts in all of it; an image's size is in its first bytes.
    const read = file.purpose === 'logo' ? file.size : Math.min(file.size, IMAGE_HEADER_BYTES);
    const image = inspectImage(file.contentType, await storage.readStart(checkedKey, read));
    if (!image || !fitsPurpose(file.purpose, image)) return refuse(context, storage, file);
    file.width = image.width;
    file.height = image.height;
  }
  if (checkedKey !== key) {
    await storage.copy(checkedKey, key);
    await storage.remove(checkedKey);
  }
  file.status = 'ready';
  await context.em.flush();
  return { ok: true, file: summary(file) };
}

/**
 * Joins the parts of a multipart upload once storage has each part at its fixed size, using storage's own list of
 * parts. An upload that an earlier attempt already joined (its transaction then failed) counts as joined when the
 * object has the announced size.
 */
async function joinParts(
  storage: FileStorage,
  key: string,
  uploadId: string,
  size: number,
): Promise<boolean> {
  const listed = await storage.listParts(key, uploadId).catch(() => null);
  if (listed) {
    const whole =
      listed.length === multipartPartCount(size) &&
      listed.every((part) => multipartPartBytes(size, part.partNumber) === part.size);
    if (!whole) return false;
    try {
      await storage.completeMultipart(key, uploadId, listed);
      return true;
    } catch {
      // Possibly joined meanwhile: storage decides below.
    }
  }
  return (await storage.stat(key))?.size === size;
}

/** Deletes a file from storage and the database at once (an abandoned upload, or a discarded file's job). */
async function purge(context: TenantContext, storage: FileStorage, file: FileRow): Promise<void> {
  const key = keyOf(file);
  if (file.uploadId) await storage.abortMultipart(key, file.uploadId);
  await storage.remove(key);
  await storage.remove(uploadKeyOf(file));
  context.em.remove(file);
  await context.em.flush();
}

/** Deletes a file from storage and the database at once, e.g. from another module's background job. */
export async function deleteFile(
  context: TenantContext,
  storage: FileStorage,
  id: string,
): Promise<void> {
  const file = await context.em.findOne(StoredFile, { id });
  if (file) await purge(context, storage, file);
}

/** Stops a pending upload and deletes what storage received of it. */
export async function abortUpload(
  context: TenantContext,
  storage: FileStorage,
  fileId: string,
): Promise<void> {
  await purge(context, storage, await requirePending(context, fileId));
}

/** The file, or null when there is none on this platform. */
export async function getFile(context: TenantContext, id: string): Promise<FileSummary | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const file = await context.em.findOne(StoredFile, { id });
  return file ? summary(file) : null;
}

/** For another module that attaches a file: it must be ready and uploaded for `purpose`. */
export async function requireReadyFile(
  context: TenantContext,
  id: string,
  purpose: FilePurpose,
): Promise<FileSummary> {
  const file = await getFile(context, id);
  if (file?.status !== 'ready' || file.purpose !== purpose) throw new FileError('not-found');
  return file;
}

/**
 * The ready images of `purpose` among `ids`, with their sizes; any other id (another purpose, not ready, not a UUID,
 * another platform's) is left out. For the modules that show them: pages (`image`, ADR 0027) and lessons
 * (`lesson-image`, PLAN 2.3c).
 */
export async function readyImages(
  context: TenantContext,
  ids: readonly string[],
  purpose: ImagePurpose = 'image',
): Promise<FileSummary[]> {
  const valid = [...new Set(ids)].filter((id) => z.uuid().safeParse(id).success);
  if (valid.length === 0) return [];
  const files = await context.em.find(
    StoredFile,
    { id: { $in: valid }, purpose, status: 'ready' },
    { orderBy: { id: 'asc' } },
  );
  return files.map(summary);
}

/**
 * A ready page image's content, to serve on public pages (ADR 0027): its bytes from storage, size and type. Null for
 * any other file, a lesson's image included (PLAN 2.3c). Page images are public by design: whoever has the page has
 * their ids.
 */
export async function openImage(
  context: TenantContext,
  storage: FileStorage,
  id: string,
): Promise<{ body: ReadableStream<Uint8Array>; size: number; contentType: string } | null> {
  const file = await getFile(context, id);
  if (file?.status !== 'ready' || file.purpose !== 'image') return null;
  const body = await storage.read(fileKey(context.tenantId, file.purpose, file.id));
  return body ? { body, size: file.size, contentType: file.contentType } : null;
}

/** A signed, short-lived link that downloads a ready file under its name (invariant 11). */
export async function fileUrl(
  context: TenantContext,
  storage: FileStorage,
  id: string,
  { expiresInSeconds }: { expiresInSeconds?: number } = {},
): Promise<string> {
  const file = await requireFile(context, id);
  if (file.status !== 'ready') throw new FileError('not-found');
  return storage.presignGet(keyOf(file), {
    fileName: file.name,
    contentType: file.contentType,
    expiresInSeconds,
  });
}

/**
 * Discards a file in the caller's transaction: it is no longer served, and the files module deletes it from storage
 * in the background once the transaction commits.
 */
export async function discardFile(
  context: TenantContext,
  events: EventBus,
  id: string,
): Promise<void> {
  const file = await requireFile(context, id);
  file.status = 'discarded';
  await context.em.flush();
  await events.emit(context, fileDiscarded, { fileId: file.id });
}

/** The job of `fileDiscarded`: deletes a discarded file; a retry or a file already gone does nothing. */
export async function purgeDiscardedFile(
  context: TenantContext,
  storage: FileStorage,
  id: string,
): Promise<void> {
  const file = await context.em.findOne(StoredFile, { id });
  if (file?.status !== 'discarded') return;
  await purge(context, storage, file);
}

/** Every file of a platform, deleted from storage when the platform is deleted (ADR 0015, 0025). */
export async function deleteTenantFiles(storage: FileStorage, tenantId: string): Promise<void> {
  if (!z.uuid().safeParse(tenantId).success) throw new Error('A tenant id is a UUID');
  await storage.removePrefix(`tenants/${tenantId}/`);
}

/** The platform's ready files for its data export: names, types and sizes, without links. */
export async function exportFiles(context: TenantContext): Promise<FileSummary[]> {
  const files = await context.em.find(
    StoredFile,
    { status: 'ready' },
    { orderBy: { createdAt: 'asc', id: 'asc' } },
  );
  return files.map(summary);
}
