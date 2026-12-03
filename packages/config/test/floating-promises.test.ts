import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/floating-promise.ts', import.meta.url));
// The fixture directory is ignored by `pnpm lint`; this test lints it on purpose.
const eslint = new ESLint({ cwd: repoRoot, ignore: false });

describe('floating promises (ADR 0018: a usage gate that is not awaited never runs before the creation)', () => {
  it('rejects a promise that is neither awaited nor handled, and accepts an awaited one', async () => {
    const [result] = await eslint.lintFiles([fixture]);
    const floating = (result?.messages ?? []).filter(
      (message) => message.ruleId === '@typescript-eslint/no-floating-promises',
    );

    expect(floating.map((message) => message.line)).toEqual([5]);
    // Type-aware linting starts a TypeScript program first: slow on a loaded machine.
  }, 30_000);
});
