import { z } from 'zod';
import { lessonImageLink } from '../../../../../../lib/lesson-images';

const UUID = z.uuid();

const notFound = () =>
  new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });

/**
 * A lesson's image (PLAN 2.3c, ADR 0031). Unlike a page's image under `/media`, it is never public (CLAUDE.md
 * invariant 11): a student who may open the lesson now, or a member of the platform's panel previewing it, is sent
 * to a signed link that lives a few minutes. Anyone else, and any id that names no image of the lesson, gets the same
 * 404, so nothing tells what exists. Under `/learn`, which the platform's pages never take (ADR 0027).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ lessonId: string; fileId: string }> },
): Promise<Response> {
  const { lessonId, fileId } = await params;
  if (!UUID.safeParse(lessonId).success || !UUID.safeParse(fileId).success) return notFound();
  const url = await lessonImageLink(lessonId, fileId);
  if (!url) return notFound();
  return new Response(null, {
    status: 302,
    headers: { Location: url, 'Cache-Control': 'private, no-store' },
  });
}
