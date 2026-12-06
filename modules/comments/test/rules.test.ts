import { describe, expect, it } from 'vitest';
import {
  COMMENT_MAX,
  COMMENT_MIN,
  COMMENT_SCHEMA,
  COMMENTS_PAGE_SIZE_MAX,
  COMMENTS_PER_MINUTE,
} from '../src/rules';

describe('comment rules (mockup Lesson "Komentarze")', () => {
  it('takes 2 to 2000 characters, at most 100 comments a page and 5 a minute per person', () => {
    expect(COMMENTS_PER_MINUTE).toBe(5);
    expect(COMMENT_MIN).toBe(2);
    expect(COMMENT_MAX).toBe(2000);
    expect(COMMENTS_PAGE_SIZE_MAX).toBe(100);
  });

  it.each([
    ['two characters', 'ok', true],
    ['one character', 'a', false],
    ['spaces around one character', '   a \n', false],
    ['only spaces', '      ', false],
    ['the longest comment', 'x'.repeat(2000), true],
    ['one character too long', 'x'.repeat(2001), false],
    ['a long one with spaces around', ` ${'x'.repeat(2000)} `, true],
  ])('%s', (_case, body, valid) => {
    expect(COMMENT_SCHEMA.safeParse({ body }).success).toBe(valid);
  });

  it('trims the text it accepts', () => {
    expect(COMMENT_SCHEMA.parse({ body: '  Dziękuję!\n' })).toEqual({ body: 'Dziękuję!' });
  });
});
