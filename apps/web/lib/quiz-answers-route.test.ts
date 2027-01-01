import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuizActionResult } from './quiz-learner';
import { POST } from '../app/(core)/learn/api/quiz-answers/route';

// The quiz's save when the student leaves it (ADR 0055). Whose attempt it is, is checked by the quizzes module, and the
// whole way by e2e/quizzes.spec.ts.

const save = vi.hoisted(() => vi.fn<(input: unknown) => Promise<QuizActionResult>>());
vi.mock('./quiz-learner', () => ({ saveQuizAnswers: save }));

const HOST = 'akademia.example.com';
const ANSWERS = { attemptId: 'a', answers: { q: ['w'] } };

/** As Next.js gives it on a server: the URL has the server's own address, the visitor's is in Host. */
const post = (body: string, headers: Record<string, string> = {}) =>
  POST(
    new Request('http://localhost:3000/learn/api/quiz-answers', {
      method: 'POST',
      headers: { host: HOST, origin: `https://${HOST}`, ...headers },
      body,
    }),
  );

beforeEach(() => {
  save.mockReset().mockResolvedValue({ ok: true });
});

describe('the answers saved when a student leaves a quiz', () => {
  it('are saved for a page of this address', async () => {
    expect((await post(JSON.stringify(ANSWERS))).status).toBe(204);
    expect(save).toHaveBeenCalledExactlyOnceWith(ANSWERS);
  });

  it('are refused from another address, or from none', async () => {
    for (const origin of ['https://evil.example', `https://other.${HOST}`, 'null', '']) {
      expect((await post(JSON.stringify(ANSWERS), { origin })).status, origin).toBe(403);
    }
    expect(save).not.toHaveBeenCalled();
  });

  it('are refused when too large, whatever the request says about its size', async () => {
    const large = JSON.stringify({ ...ANSWERS, more: 'ż'.repeat(600 * 1024) });
    expect((await post(large)).status).toBe(413);
    expect((await post('{}', { 'content-length': String(1024 * 1024) })).status).toBe(413);
    expect(save).not.toHaveBeenCalled();
  });

  it('are refused when they are not JSON', async () => {
    expect((await post('{')).status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });

  it('answer with an error when the quiz does not take them', async () => {
    save.mockResolvedValue({ ok: false, refusal: 'not-found', items: [] });
    expect((await post(JSON.stringify(ANSWERS))).status).toBe(422);
  });
});
