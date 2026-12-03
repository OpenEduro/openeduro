import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { getAuth } from './auth';
import { loginUrl, REQUEST_PATH_HEADER } from './request-path';

/** The session, or null; looked up once per request however many layouts and pages ask (React `cache`). */
export const currentSession = cache(async () =>
  getAuth().api.getSession({ headers: await headers() }),
);

/**
 * The signed-in user's session, or a redirect to the login page that brings them back (ADR 0012). Call it in every
 * panel layout, page and server action before reading data: layouts render in parallel with pages, so a page
 * cannot rely on its layout's check.
 */
export async function requireSession() {
  const session = await currentSession();
  if (!session) redirect(loginUrl((await headers()).get(REQUEST_PATH_HEADER)));
  return session;
}
