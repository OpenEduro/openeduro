import { withTenant } from '@openeduro/db';
import { openImage } from '@openeduro/files';
import { z } from 'zod';
import { getOrm } from '../../../../lib/db';
import { getStorage } from '../../../../lib/media';

const UUID = z.uuid();

const notFound = () =>
  new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });

/**
 * A page's image (PLAN 4, ADR 0027): public by design, since a published page shows it to anyone. Only ready images
 * uploaded for pages are served; any other file of the platform is not found here. A file never changes under its
 * id (a new image is a new file), so browsers and caches keep it for a year. The response cannot run as a document:
 * no type sniffing and a sandbox without any source.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ tenantId: string; fileId: string }> },
): Promise<Response> {
  const { tenantId, fileId } = await params;
  if (!UUID.safeParse(tenantId).success || !UUID.safeParse(fileId).success) return notFound();
  const image = await withTenant(await getOrm(), tenantId, (em) =>
    openImage({ em, tenantId }, getStorage(), fileId),
  );
  if (!image) return notFound();
  return new Response(image.body, {
    headers: {
      'Content-Type': image.contentType,
      'Content-Length': String(image.size),
      'Content-Disposition': 'inline',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
}
