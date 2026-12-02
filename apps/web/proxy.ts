import { NextResponse, type NextRequest } from 'next/server';
import { REQUEST_PATH_HEADER } from './lib/request-path';

/**
 * Passes the requested path to the creator panel's layout, which needs it for the login redirect. It always
 * overwrites the header, so a client cannot choose it. The session itself is checked in the layout (ADR 0012).
 */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set(REQUEST_PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: '/admin/:path*' };
