import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const eslint = new ESLint({ cwd: repoRoot });

async function literalErrors(
  code: string,
  filePath = 'apps/web/app/sample/page.tsx',
): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).filter((m) => m.ruleId === 'openeduro/no-literal-ui-text').length;
}

describe('openeduro/no-literal-ui-text (CLAUDE.md invariant 7)', () => {
  it.each([
    ['JSX text', 'export const A = () => <p>Witaj</p>;'],
    ['a string in braces', "export const A = () => <p>{'Witaj'}</p>;"],
    ['an alt text', 'export const A = () => <img alt="Logo" src="/x.png" />;'],
    ['an aria-label', 'export const A = () => <button aria-label="Zamknij" />;'],
    ['a placeholder', 'export const A = () => <input placeholder="Email" />;'],
    ['a template literal', 'export const A = () => <p>{`Witaj`}</p>;'],
    ['a template literal attribute', 'export const A = () => <img alt={`Logo`} src="/x.png" />;'],
    ['a children prop', 'export const A = () => <p children="Witaj" />;'],
    ['text in a fragment', "export const A = () => <>{'Witaj'}</>;"],
    [
      'a logical expression',
      "declare const c: boolean;\nexport const A = () => <p>{c && 'Tekst'}</p>;",
    ],
  ])('reports %s', async (_case, code) => {
    expect(await literalErrors(code)).toBe(1);
  });

  it('reports both branches of a conditional', async () => {
    const code = "declare const c: boolean;\nexport const A = () => <p>{c ? 'Tak' : 'Nie'}</p>;";

    expect(await literalErrors(code)).toBe(2);
  });

  it.each([
    [
      'translated text',
      "declare const t: (k: string) => string;\nexport const A = () => <p>{t('home.title')}</p>;",
    ],
    ['the product name', 'export const A = () => <h1>OpenEduro</h1>;'],
    ['symbols only', 'export const A = () => <span> · → × 42 </span>;'],
    ['non-text attributes', 'export const A = () => <a href="/courses" className="link" />;'],
  ])('allows %s', async (_case, code) => {
    expect(await literalErrors(code)).toBe(0);
  });

  it('does not apply to e2e tests', async () => {
    expect(
      await literalErrors('export const A = () => <p>Witaj</p>;', 'apps/web/e2e/sample.spec.tsx'),
    ).toBe(0);
  });
});
