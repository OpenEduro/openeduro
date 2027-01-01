import { z } from 'zod';
import { ZOOM_SCOPES } from '../rules';
import { HTTPS_LINK, ServiceError, call, read, type Answer, type Call, type Fetch } from './http';

// Zoom with the creator's own Server-to-Server OAuth app (ADR 0059):
// https://developers.zoom.us/docs/internal-apps/s2s-oauth/ and https://developers.zoom.us/docs/api/meetings/

export interface ZoomKeys {
  accountId: string;
  clientId: string;
  clientSecret: string;
}

export interface ZoomMeeting {
  /** Only the meeting's name: the person booked with is no business of Zoom's before they join. */
  topic: string;
  startsAt: Date;
  minutes: number;
}

export interface ZoomClient {
  /** Asks for a token with the keys, and whether the app may do what meetings need. */
  check(keys: ZoomKeys): Promise<void>;
  create(keys: ZoomKeys, meeting: ZoomMeeting): Promise<{ id: string; link: string }>;
  /** False when Zoom knows no such meeting. */
  update(keys: ZoomKeys, id: string, meeting: ZoomMeeting): Promise<boolean>;
  /** Gone already is as good as deleted. */
  remove(keys: ZoomKeys, id: string): Promise<void>;
}

/** The older form, which covers all of ZOOM_SCOPES. */
const OLD_SCOPE = 'meeting:write:admin';

const TOKEN = z.object({
  access_token: z.string().min(1),
  expires_in: z.number(),
  scope: z.string().default(''),
});
const MEETING = z.object({
  id: z.union([z.number(), z.string().min(1)]).transform(String),
  join_url: HTTPS_LINK,
});
const MEETING_ID = /^\d{1,20}$/;

export function createZoomClient({
  fetch = globalThis.fetch,
  baseUrl = null,
}: { fetch?: Fetch; baseUrl?: string | null } = {}): ZoomClient {
  const oauth = baseUrl ?? 'https://zoom.us';
  const api = `${baseUrl ?? 'https://api.zoom.us'}/v2`;
  const tokens = new Map<string, { token: string; until: number }>();
  const keyOf = (keys: ZoomKeys) =>
    JSON.stringify([keys.accountId, keys.clientId, keys.clientSecret]);

  async function grant({ accountId, clientId, clientSecret }: ZoomKeys) {
    const answer = await call(fetch, `${oauth}/oauth/token`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      },
      form: { grant_type: 'account_credentials', account_id: accountId },
    });
    if (answer.status >= 400) {
      throw new ServiceError('invalid-credentials', `token HTTP ${answer.status}`);
    }
    return read(answer, TOKEN);
  }

  async function accessToken(keys: ZoomKeys): Promise<string> {
    const known = tokens.get(keyOf(keys));
    if (known && known.until > Date.now()) return known.token;
    for (const [key, { until }] of tokens) if (until <= Date.now()) tokens.delete(key);
    const { access_token, expires_in } = await grant(keys);
    tokens.set(keyOf(keys), { token: access_token, until: Date.now() + (expires_in - 60) * 1000 });
    return access_token;
  }

  async function ask(keys: ZoomKeys, path: string, request: Call = {}): Promise<Answer> {
    const send = async () =>
      call(fetch, `${api}${path}`, {
        ...request,
        headers: { authorization: `Bearer ${await accessToken(keys)}` },
      });
    let answer = await send();
    if (answer.status === 401) {
      tokens.delete(keyOf(keys));
      answer = await send();
    }
    if (answer.status === 401 || answer.status === 403) {
      throw new ServiceError('invalid-credentials', `HTTP ${answer.status}`);
    }
    return answer;
  }

  const bodyOf = ({ topic, startsAt, minutes }: ZoomMeeting) => ({
    topic,
    type: 2,
    start_time: startsAt.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    duration: minutes,
  });
  const at = (id: string) => {
    if (!MEETING_ID.test(id)) throw new ServiceError('rejected', 'meeting id');
    return `/meetings/${id}`;
  };

  return {
    check: async (keys) => {
      const given = new Set((await grant(keys)).scope.split(/[\s,]+/));
      if (!given.has(OLD_SCOPE) && !ZOOM_SCOPES.every((scope) => given.has(scope))) {
        throw new ServiceError('missing-scopes');
      }
    },
    create: async (keys, meeting) => {
      const json = bodyOf(meeting);
      const answer = await ask(keys, '/users/me/meetings', { method: 'POST', json });
      const { id, join_url: link } = read(answer, MEETING);
      return { id, link };
    },
    update: async (keys, id, meeting) => {
      const answer = await ask(keys, at(id), { method: 'PATCH', json: bodyOf(meeting) });
      if (answer.status === 404) return false;
      read(answer, z.unknown());
      return true;
    },
    remove: async (keys, id) => {
      const answer = await ask(keys, at(id), { method: 'DELETE' });
      if (answer.status !== 404) read(answer, z.unknown());
    },
  };
}
