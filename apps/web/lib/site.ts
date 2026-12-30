import { headers } from 'next/headers';
import { cache } from 'react';
import { getAuth } from './auth';
import { platformProfile } from './platform';

/** The platform whose address a request of its pages came to (PLAN 4, ADR 0027). */
export interface Site {
  tenantId: string;
  name: string;
  language: 'pl' | 'en';
  /** The platform's own address, e.g. `https://anna.openeduro.app`, for canonical addresses. */
  origin: string;
  /** Where its page images are served. */
  mediaBase: string;
  /** Its brand colour, the primary colour of its pages (ADR 0040). */
  brandColor: string | null;
}

/**
 * The platform of the request's address, the same way the student area finds it (`auth.platformOfHost`, ADR 0028),
 * or null when the address serves none or the platform waits for its deletion: its pages are then closed too
 * (ADR 0015). Looked up once per request; never throws `notFound()`, so the platform's files (robots rules, sitemap)
 * can answer 404 themselves.
 */
export const currentSite = cache(async (): Promise<Site | null> => {
  // The request first: reading it makes the routes that ask dynamic, so none is rendered when the app is built.
  const host = (await headers()).get('host') ?? '';
  const auth = getAuth();
  const platform = await auth.platformOfHost(host);
  if (!platform) return null;
  const profile = await platformProfile(platform.id);
  if (profile.deletionDueAt !== null) return null;
  return {
    tenantId: platform.id,
    name: platform.name,
    language: profile.locale ?? 'pl',
    origin: auth.studentAreaOrigin(platform),
    mediaBase: `/media/${platform.id}`,
    brandColor: profile.brandColor,
  };
});
