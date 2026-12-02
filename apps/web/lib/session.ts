import { headers } from 'next/headers';
import { cache } from 'react';
import { getAuth } from './auth';

/** The signed-in user's session, looked up once per request however many layouts and pages ask (React `cache`). */
export const currentSession = cache(async () =>
  getAuth().api.getSession({ headers: await headers() }),
);
