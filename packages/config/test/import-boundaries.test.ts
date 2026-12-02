import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const eslint = new ESLint({ cwd: repoRoot });

async function restrictedImportErrors(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? [])
    .filter((message) => message.ruleId === 'no-restricted-imports')
    .map((message) => message.message);
}

describe('import boundaries (CLAUDE.md invariants 1 and 4)', () => {
  it('rejects Next.js imports in modules', async () => {
    const errors = await restrictedImportErrors(
      "import { headers } from 'next/headers';\nexport const read = headers;\n",
      'modules/sample/src/index.ts',
    );

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('must not import Next.js');
  });

  it('allows Next.js imports in apps/web', async () => {
    const errors = await restrictedImportErrors(
      "import { headers } from 'next/headers';\nexport const read = headers;\n",
      'apps/web/app/page.tsx',
    );

    expect(errors).toEqual([]);
  });

  it.each([
    ['apps/web/app/page.tsx', "import { sso } from '../../ee/sso';\nexport const x = sso;\n"],
    [
      'modules/sample/src/index.ts',
      "import { sso } from '@openeduro/ee-sso';\nexport const x = sso;\n",
    ],
    [
      'packages/db/src/index.ts',
      "import { plans } from '@openeduro/cloud';\nexport const x = plans;\n",
    ],
  ])('rejects commercial or hosted-edition imports in %s', async (filePath, code) => {
    const errors = await restrictedImportErrors(code, filePath);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('must not import commercial or hosted-edition code');
  });

  it('allows imports between open-source packages', async () => {
    const errors = await restrictedImportErrors(
      "import { db } from '@openeduro/db';\nexport const x = db;\n",
      'modules/sample/src/index.ts',
    );

    expect(errors).toEqual([]);
  });
});
