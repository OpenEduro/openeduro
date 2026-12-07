// Browser-safe: the lesson's embedded player (Bunny Stream) speaks player.js, a small postMessage protocol
// (https://github.com/embedly/player.js, its SPEC.md; ADR 0029). Its npm package is declared only as "BSD" (no SPDX
// id, so the license check refuses it) and unmaintained since 2017; the few messages the lesson needs are these.

export const PLAYER_JS_CONTEXT = 'player.js';
/** The protocol version player.js receivers expect in messages. */
export const PLAYER_JS_VERSION = '0.0.11';

/** The events the lesson listens to. */
export const PLAYER_EVENTS = ['timeupdate', 'pause', 'ended', 'play'] as const;
export type PlayerEvent = (typeof PLAYER_EVENTS)[number] | 'ready';

/** A message to the player: a method and its value, as player.js sends it (a JSON string). */
export function playerMessage(method: string, value?: unknown): string {
  return JSON.stringify({
    context: PLAYER_JS_CONTEXT,
    version: PLAYER_JS_VERSION,
    method,
    ...(value === undefined ? {} : { value }),
  });
}

/** What the player reported: an event, with the time for `timeupdate`. */
export type PlayerReport =
  | { event: 'ready' | 'pause' | 'ended' | 'play' }
  | { event: 'timeupdate'; seconds: number; duration: number | null };

function parsed(data: unknown): Record<string, unknown> | null {
  if (typeof data === 'string') {
    try {
      const value: unknown = JSON.parse(data);
      return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : null;
}

/** A player.js event from a message's data (a JSON string or an object), or null for anything else. */
export function playerReport(data: unknown): PlayerReport | null {
  const message = parsed(data);
  if (message?.context !== PLAYER_JS_CONTEXT) return null;
  const { event, value } = message;
  if (event === 'ready' || event === 'pause' || event === 'ended' || event === 'play') {
    return { event };
  }
  if (event !== 'timeupdate' || typeof value !== 'object' || value === null) return null;
  const { seconds, duration } = value as { seconds?: unknown; duration?: unknown };
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return null;
  return {
    event,
    seconds,
    duration: typeof duration === 'number' && Number.isFinite(duration) ? duration : null,
  };
}
