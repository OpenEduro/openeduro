import { describe, expect, it } from 'vitest';
import { playerMessage, playerReport } from './player-js';

describe("player.js messages (the lesson's embedded player, ADR 0029)", () => {
  it('sends methods as player.js does: a JSON string with its context and version', () => {
    expect(JSON.parse(playerMessage('addEventListener', 'timeupdate'))).toEqual({
      context: 'player.js',
      version: '0.0.11',
      method: 'addEventListener',
      value: 'timeupdate',
    });
    expect(JSON.parse(playerMessage('play'))).toEqual({
      context: 'player.js',
      version: '0.0.11',
      method: 'play',
    });
  });

  it('reads events sent as JSON strings or as objects', () => {
    expect(playerReport('{"context":"player.js","event":"ready","value":{}}')).toEqual({
      event: 'ready',
    });
    expect(
      playerReport({
        context: 'player.js',
        event: 'timeupdate',
        value: { seconds: 12.5, duration: 600 },
      }),
    ).toEqual({ event: 'timeupdate', seconds: 12.5, duration: 600 });
    expect(
      playerReport({ context: 'player.js', event: 'timeupdate', value: { seconds: 3 } }),
    ).toEqual({
      event: 'timeupdate',
      seconds: 3,
      duration: null,
    });
    expect(playerReport({ context: 'player.js', event: 'ended' })).toEqual({ event: 'ended' });
  });

  it('ignores anything else', () => {
    for (const data of [
      null,
      42,
      'not json',
      '"player.js"',
      { event: 'pause' },
      { context: 'other', event: 'pause' },
      { context: 'player.js', event: 'seeked' },
      { context: 'player.js', event: 'timeupdate', value: { seconds: 'x' } },
      { context: 'player.js', event: 'timeupdate', value: { seconds: Number.NaN } },
      { context: 'player.js', event: 'timeupdate' },
    ]) {
      expect(playerReport(data)).toBeNull();
    }
  });
});
