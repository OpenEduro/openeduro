import { ZOOM_SCOPES } from './rules';
import { createGoogleCalendar, type GoogleCalendar } from './services/google';
import { createZoomClient, type ZoomClient } from './services/zoom';

/**
 * In-memory Google and Zoom for tests and the e2e stub (ADR 0059): they answer as their documentation describes and
 * keep the events and meetings they are sent.
 */

export const FAKE_GOOGLE = { clientId: 'google-test-client', clientSecret: 'google-test-secret' };
export const FAKE_ZOOM = {
  accountId: 'zoom-test-account',
  clientId: 'zoom-test-client',
  clientSecret: 'zoom-test-secret',
};

export type FakeFailure =
  | { status: number; body?: unknown }
  /** No answer. */
  | 'network'
  /** The service did what it was asked, but its answer was lost. */
  | 'lost';

export interface FakeEvent {
  id: string;
  account: string;
  summary: string;
  description: string;
  location: string;
  start: string;
  end: string;
  status: 'confirmed' | 'cancelled';
  meet: string | null;
}
export interface FakeZoomMeeting {
  id: string;
  topic: string;
  start: string;
  minutes: number;
}

export interface FakeServices {
  google: GoogleCalendar;
  zoom: ZoomClient;
  handle(request: Request): Promise<Response>;
  /** `METHOD /path` of each request so far, without the tokens'. */
  requests: string[];
  /** The next requests to a path that starts with this. */
  failNext(path: string, ...failures: FakeFailure[]): void;
  /** Who gives the permission next, and for what; all of it by default. */
  account(email: string, scopes?: string[]): void;
  /** As if the creator took the permission back at Google. */
  takeBack(email: string): void;
  events(): FakeEvent[];
  /** The creator's own plans in the calendar. */
  addBusy(email: string, from: Date, until: Date): void;
  meetings(): FakeZoomMeeting[];
  /** Keys and permissions Zoom knows; null for an app switched off. */
  zoomScopes(scopes: readonly string[] | null): void;
  removeMeeting(id: string): void;
}

type Json = Record<string, unknown>;
const json = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const part = (body: Json, name: string) => (body[name] ?? {}) as Json;

const ALL_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.freebusy',
  'https://www.googleapis.com/auth/calendar.events.owned',
];

export function createFakeServices(): FakeServices {
  let last = 0;
  const next = () => (last += 1);
  let person = { email: 'anna@example.com', scopes: ALL_SCOPES };
  let zoomScopes: readonly string[] | null = ZOOM_SCOPES;
  const codes = new Map<string, { email: string; scopes: string[]; challenge: string }>();
  const grants = new Map<string, string>();
  const access = new Map<string, string>();
  const events = new Map<string, FakeEvent>();
  const busy = new Map<string, { start: string; end: string }[]>();
  const meetings = new Map<string, FakeZoomMeeting>();
  const failures: { path: string; failure: FakeFailure }[] = [];
  const requests: string[] = [];

  const refusal = (status: number, reason: string) =>
    json({ error: { code: status, errors: [{ reason }] } }, status);

  /** The creator presses "Allow" at once. */
  function consent(query: URLSearchParams): Response {
    const code = `code-${next()}`;
    codes.set(code, { ...person, challenge: query.get('code_challenge') ?? '' });
    const back = new URL(query.get('redirect_uri') ?? '');
    back.searchParams.set('code', code);
    back.searchParams.set('state', query.get('state') ?? '');
    return new Response(null, { status: 302, headers: { location: back.href } });
  }

  async function googleToken(form: URLSearchParams): Promise<Response> {
    if (
      form.get('client_id') !== FAKE_GOOGLE.clientId ||
      form.get('client_secret') !== FAKE_GOOGLE.clientSecret
    ) {
      return json({ error: 'invalid_client' }, 401);
    }
    const token = `access-${next()}`;
    const answer = { access_token: token, expires_in: 3599, token_type: 'Bearer' };
    if (form.get('grant_type') === 'refresh_token') {
      const email = grants.get(form.get('refresh_token') ?? '');
      if (!email) return json({ error: 'invalid_grant' }, 400);
      access.set(token, email);
      return json(answer);
    }
    const code = codes.get(form.get('code') ?? '');
    codes.delete(form.get('code') ?? '');
    const verifier = new TextEncoder().encode(form.get('code_verifier') ?? '');
    const digest = Buffer.from(await crypto.subtle.digest('SHA-256', verifier));
    if (!code || digest.toString('base64url') !== code.challenge) {
      return json({ error: 'invalid_grant' }, 400);
    }
    const refresh = `refresh-${next()}`;
    grants.set(refresh, code.email);
    access.set(token, code.email);
    const identity = Buffer.from(JSON.stringify({ email: code.email })).toString('base64url');
    return json({
      ...answer,
      refresh_token: refresh,
      scope: code.scopes.join(' '),
      id_token: `header.${identity}.signature`,
    });
  }

  function takeBack(email: string): void {
    for (const [token, owner] of grants) if (owner === email) grants.delete(token);
    for (const [token, owner] of access) if (owner === email) access.delete(token);
  }

  function fill(event: FakeEvent, body: Json): Response {
    const conference = body.conferenceData;
    Object.assign(event, {
      summary: text(body.summary),
      description: text(body.description),
      location: text(body.location),
      start: text(part(body, 'start').dateTime),
      end: text(part(body, 'end').dateTime),
      status: 'confirmed',
      ...(conference === undefined
        ? {}
        : { meet: conference ? `https://meet.google.com/fake-${next()}` : null }),
    });
    events.set(`${event.account}/${event.id}`, event);
    return json({ id: event.id, ...(event.meet ? { hangoutLink: event.meet } : {}) });
  }

  function calendar(method: string, path: string, body: Json, email: string): Response {
    if (path === '/calendar/v3/freeBusy') {
      const from = text(body.timeMin);
      const until = text(body.timeMax);
      const own = [...events.values()].filter(
        ({ account, status }) => account === email && status === 'confirmed',
      );
      const taken = [...own, ...(busy.get(email) ?? [])]
        .filter(({ start, end }) => start < until && end > from)
        .map(({ start, end }) => ({ start, end }));
      return json({ calendars: { primary: { busy: taken } } });
    }
    const id = /^\/calendar\/v3\/calendars\/primary\/events(?:\/([0-9a-v]+))?$/.exec(path)?.[1];
    if (method === 'POST') {
      const made = text(body.id);
      if (events.has(`${email}/${made}`)) return refusal(409, 'duplicate');
      return fill({ id: made, account: email, meet: null } as FakeEvent, body);
    }
    const event = events.get(`${email}/${id}`);
    if (!event) return refusal(404, 'notFound');
    if (method === 'PATCH') return fill(event, body);
    if (event.status === 'cancelled') return refusal(410, 'deleted');
    event.status = 'cancelled';
    return json(null, 204);
  }

  function zoom(method: string, path: string, body: Json): Response {
    const start = text(body.start_time);
    const data = { topic: text(body.topic), start, minutes: Number(body.duration) };
    if (method === 'POST') {
      const id = String(80_000_000_000 + next());
      meetings.set(id, { id, ...data });
      return json({ id: Number(id), join_url: `https://zoom.us/j/${id}?pwd=fake` }, 201);
    }
    const id = path.split('/').at(-1) ?? '';
    if (!meetings.has(id)) return json({ code: 3001, message: 'Meeting does not exist' }, 404);
    if (method === 'DELETE') meetings.delete(id);
    else meetings.set(id, { id, ...data });
    return json(null, 204);
  }

  async function answer(request: Request): Promise<Response> {
    const { pathname: path, searchParams } = new URL(request.url);
    const sent = await request.text();
    if (path === '/o/oauth2/v2/auth') return consent(searchParams);
    if (path === '/token') return googleToken(new URLSearchParams(sent));
    if (path === '/revoke') {
      const email = grants.get(new URLSearchParams(sent).get('token') ?? '');
      if (email) takeBack(email);
      return json({}, email ? 200 : 400);
    }
    const authorization = request.headers.get('authorization') ?? '';
    if (path === '/oauth/token') {
      const keys = `${FAKE_ZOOM.clientId}:${FAKE_ZOOM.clientSecret}`;
      const known =
        authorization === `Basic ${Buffer.from(keys).toString('base64')}` &&
        new URLSearchParams(sent).get('account_id') === FAKE_ZOOM.accountId;
      if (!known || !zoomScopes) return json({ error: 'invalid_client' }, 400);
      return json({ access_token: 'zoom-access', expires_in: 3599, scope: zoomScopes.join(' ') });
    }
    const body = (sent ? JSON.parse(sent) : {}) as Json;
    const token = authorization.replace('Bearer ', '');
    if (path.startsWith('/v2/')) {
      if (token !== 'zoom-access' || !zoomScopes) return json({ code: 124 }, 401);
      return zoom(request.method, path, body);
    }
    const email = access.get(token);
    if (!email) return refusal(401, 'authError');
    return calendar(request.method, path, body, email);
  }

  async function handle(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (!pathname.endsWith('/token')) requests.push(`${request.method} ${pathname}`);
    const index = failures.findIndex(({ path }) => pathname.startsWith(path));
    const failure = index < 0 ? undefined : failures.splice(index, 1)[0]?.failure;
    if (failure === 'network') throw new TypeError('fetch failed');
    if (failure && failure !== 'lost') return json(failure.body ?? {}, failure.status);
    const answered = await answer(request);
    if (failure === 'lost') throw new TypeError('fetch failed');
    return answered;
  }

  const fetch = (url: string, init?: RequestInit) => handle(new Request(url, init));
  return {
    google: createGoogleCalendar({ ...FAKE_GOOGLE, fetch }),
    zoom: createZoomClient({ fetch }),
    handle,
    requests,
    failNext: (path, ...list) => {
      for (const failure of list) failures.push({ path, failure });
    },
    account: (email, scopes = ALL_SCOPES) => {
      person = { email, scopes };
    },
    takeBack,
    events: () => [...events.values()].map((event) => ({ ...event })),
    addBusy: (email, from, until) => {
      const time = { start: from.toISOString(), end: until.toISOString() };
      busy.set(email, [...(busy.get(email) ?? []), time]);
    },
    meetings: () => [...meetings.values()],
    zoomScopes: (scopes) => {
      zoomScopes = scopes;
    },
    removeMeeting: (id) => void meetings.delete(id),
  };
}
