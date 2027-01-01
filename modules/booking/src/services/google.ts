import { z } from 'zod';
import type { BusyTime } from '../rules';
import { HTTPS_LINK, ServiceError, call, read, type Answer, type Call, type Fetch } from './http';

// Google Calendar and Meet (ADR 0059), with the installation's own OAuth client:
// https://developers.google.com/identity/protocols/oauth2/web-server and
// https://developers.google.com/workspace/calendar/api/v3/reference

const BUSY_SCOPE = 'https://www.googleapis.com/auth/calendar.freebusy';
const EVENTS_SCOPE = 'https://www.googleapis.com/auth/calendar.events.owned';
/** `openid email` name the connected account on the settings screen. */
const SCOPES = ['openid', 'email', BUSY_SCOPE, EVENTS_SCOPE];

/** The busy times are asked for while a visitor waits. */
const BUSY_TIMEOUT_MS = 4_000;

export interface CalendarEvent {
  /** Made from the meeting's id, so the same meeting never gets two events. */
  id: string;
  title: string;
  description: string;
  location: string;
  startsAt: Date;
  endsAt: Date;
  /** `create` asks for a Meet link, `keep` leaves the event's own, `none` takes it away. */
  meet: { create: string } | 'keep' | 'none';
}

export interface GoogleCalendar {
  /** Where the creator gives the permission. */
  authorizationUrl(input: { state: string; challenge: string; redirectUri: string }): string;
  /** Trades the code from Google's redirect for a lasting permission. */
  authorize(input: {
    code: string;
    verifier: string;
    redirectUri: string;
  }): Promise<{ refreshToken: string; email: string }>;
  revoke(refreshToken: string): Promise<void>;
  /** When the main calendar is busy. */
  busy(refreshToken: string, from: Date, to: Date): Promise<BusyTime[]>;
  /** Adds the event or brings it up to date; `known` when it was added before. Answers with its Meet link. */
  putEvent(
    refreshToken: string,
    event: CalendarEvent,
    options: { known: boolean },
  ): Promise<{ link: string | null }>;
  /** Gone already is as good as deleted. */
  deleteEvent(refreshToken: string, id: string): Promise<void>;
}

const TOKEN = z.object({ access_token: z.string().min(1), expires_in: z.number() });
const GRANT = TOKEN.extend({
  refresh_token: z.string().min(1).optional(),
  scope: z.string(),
  id_token: z.string(),
});
const IDENTITY = z.object({ email: z.email().max(254) });
const moment = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const BUSY = z.object({
  calendars: z.object({
    primary: z.object({
      busy: z.array(z.object({ start: moment, end: moment })).default([]),
      errors: z.array(z.unknown()).default([]),
    }),
  }),
});
const EVENT = z.object({
  hangoutLink: HTTPS_LINK.optional(),
  conferenceData: z
    .object({
      entryPoints: z.array(z.object({ entryPointType: z.string(), uri: z.string() })).optional(),
    })
    .nullish(),
});
const REFUSAL = z.object({
  error: z.object({
    errors: z.array(z.object({ reason: z.string() })).default([]),
    status: z.string().optional(),
  }),
});
const TOKEN_REFUSAL = z.object({ error: z.string() });

/** Who gave the permission. The token came straight from Google over TLS, so its signature is not checked again. */
function emailIn(idToken: string): string {
  try {
    const payload = Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString();
    return IDENTITY.parse(JSON.parse(payload)).email;
  } catch {
    throw new ServiceError('rejected', 'no account');
  }
}

const LATER = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'quotaExceeded',
  'dailyLimitExceeded',
]);

/** Google answers 403 to a permission that is missing, to too many requests and to what it does not allow at all. */
function assertAllowed({ status, body }: Answer): void {
  if (status === 401) throw new ServiceError('invalid-credentials', 'HTTP 401');
  if (status !== 403) return;
  const refusal = REFUSAL.safeParse(body);
  const reasons = refusal.success ? refusal.data.error.errors.map(({ reason }) => reason) : [];
  if (reasons.some((reason) => LATER.has(reason))) throw new ServiceError('unreachable', 'limit');
  if (reasons.includes('accessNotConfigured')) throw new ServiceError('api-disabled');
  const missing = reasons.includes('insufficientPermissions');
  throw new ServiceError(missing ? 'invalid-credentials' : 'rejected', 'HTTP 403');
}

export function createGoogleCalendar({
  clientId,
  clientSecret,
  fetch = globalThis.fetch,
  baseUrl = null,
}: {
  clientId: string;
  clientSecret: string;
  fetch?: Fetch;
  /** An e2e stub's address, in place of all of Google's. */
  baseUrl?: string | null;
}): GoogleCalendar {
  const consent = `${baseUrl ?? 'https://accounts.google.com'}/o/oauth2/v2/auth`;
  const oauth = baseUrl ?? 'https://oauth2.googleapis.com';
  const calendar = `${baseUrl ?? 'https://www.googleapis.com'}/calendar/v3`;
  const events = `${calendar}/calendars/primary/events`;
  /** Access tokens by the permission they came from; each works for about an hour. */
  const tokens = new Map<string, { token: string; until: number }>();

  async function token(form: Record<string, string>): Promise<Answer> {
    const answer = await call(fetch, `${oauth}/token`, {
      method: 'POST',
      form: { client_id: clientId, client_secret: clientSecret, ...form },
    });
    const refusal = answer.status >= 400 ? TOKEN_REFUSAL.safeParse(answer.body) : null;
    if (refusal) {
      // Taken back by the creator, run out, or this installation's client was changed.
      const code = refusal.data?.error === 'invalid_request' ? 'rejected' : 'invalid-credentials';
      throw new ServiceError(code, `token HTTP ${answer.status}`);
    }
    return answer;
  }

  async function accessToken(refreshToken: string): Promise<string> {
    const known = tokens.get(refreshToken);
    if (known && known.until > Date.now()) return known.token;
    for (const [key, { until }] of tokens) if (until <= Date.now()) tokens.delete(key);
    const answer = await token({ grant_type: 'refresh_token', refresh_token: refreshToken });
    const { access_token, expires_in } = read(answer, TOKEN);
    // A minute less, so it does not run out on its way.
    tokens.set(refreshToken, { token: access_token, until: Date.now() + (expires_in - 60) * 1000 });
    return access_token;
  }

  async function ask(refreshToken: string, url: string, request: Call = {}): Promise<Answer> {
    const send = async () =>
      call(fetch, url, {
        ...request,
        headers: { authorization: `Bearer ${await accessToken(refreshToken)}` },
      });
    let answer = await send();
    if (answer.status === 401) {
      // The kept token may have been taken back before its time; a fresh one decides.
      tokens.delete(refreshToken);
      answer = await send();
    }
    assertAllowed(answer);
    return answer;
  }

  const bodyOf = ({ meet, ...event }: CalendarEvent) => ({
    summary: event.title,
    description: event.description,
    location: event.location,
    start: { dateTime: event.startsAt.toISOString() },
    end: { dateTime: event.endsAt.toISOString() },
    // Brings back an event the creator deleted while its meeting goes on.
    status: 'confirmed',
    ...(meet === 'keep'
      ? {}
      : {
          conferenceData:
            meet === 'none'
              ? null
              : {
                  createRequest: {
                    requestId: meet.create,
                    conferenceSolutionKey: { type: 'hangoutsMeet' },
                  },
                },
        }),
  });

  return {
    authorizationUrl: ({ state, challenge, redirectUri }) => {
      const query = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: SCOPES.join(' '),
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        // A lasting permission, which Google gives only when it asks.
        access_type: 'offline',
        prompt: 'consent select_account',
      });
      return `${consent}?${query}`;
    },

    authorize: async ({ code, verifier, redirectUri }) => {
      const answer = await token({
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
      });
      const grant = read(answer, GRANT);
      const given = new Set(grant.scope.split(' '));
      if (!grant.refresh_token || !given.has(BUSY_SCOPE) || !given.has(EVENTS_SCOPE)) {
        throw new ServiceError('missing-scopes');
      }
      return { refreshToken: grant.refresh_token, email: emailIn(grant.id_token) };
    },

    revoke: async (refreshToken) => {
      tokens.delete(refreshToken);
      await call(fetch, `${oauth}/revoke`, { method: 'POST', form: { token: refreshToken } });
    },

    busy: async (refreshToken, from, to) => {
      const answer = await ask(refreshToken, `${calendar}/freeBusy`, {
        method: 'POST',
        json: {
          timeMin: from.toISOString(),
          timeMax: to.toISOString(),
          items: [{ id: 'primary' }],
        },
        timeoutMs: BUSY_TIMEOUT_MS,
      });
      const { primary } = read(answer, BUSY).calendars;
      if (primary.errors.length > 0) throw new ServiceError('rejected', 'busy times');
      return primary.busy.map(({ start, end }) => ({ from: start, until: end }));
    },

    putEvent: async (refreshToken, event, { known }) => {
      const add = () =>
        ask(refreshToken, `${events}?conferenceDataVersion=1`, {
          method: 'POST',
          json: { id: event.id, ...bodyOf(event) },
        });
      const change = () =>
        ask(refreshToken, `${events}/${event.id}?conferenceDataVersion=1`, {
          method: 'PATCH',
          json: bodyOf(event),
        });
      let answer = await (known ? change() : add());
      // Added before and the answer was lost; or the creator emptied the calendar.
      if (!known && answer.status === 409) answer = await change();
      else if (known && (answer.status === 404 || answer.status === 410)) answer = await add();
      const { hangoutLink, conferenceData } = read(answer, EVENT);
      const video = conferenceData?.entryPoints?.find((each) => each.entryPointType === 'video');
      const link = HTTPS_LINK.safeParse(hangoutLink ?? video?.uri);
      return { link: link.success ? link.data : null };
    },

    deleteEvent: async (refreshToken, id) => {
      const answer = await ask(refreshToken, `${events}/${id}`, { method: 'DELETE' });
      if (answer.status !== 404 && answer.status !== 410) read(answer, z.unknown());
    },
  };
}
