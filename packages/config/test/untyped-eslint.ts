import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

/**
 * ESLint for rule tests that lint code under made-up file paths. Those files belong to no tsconfig, so type-aware
 * parsing is off, and with it the one type-aware rule (tested on a real file in `floating-promises.test.ts`).
 */
export function untypedEslint(): ESLint {
  return new ESLint({
    cwd: repoRoot,
    overrideConfig: {
      languageOptions: { parserOptions: { projectService: false } },
      rules: { '@typescript-eslint/no-floating-promises': 'off' },
    },
  });
}
