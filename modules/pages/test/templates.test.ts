import { validateDocument } from '@openeduro/page-document/document';
import { headingOutline } from '@openeduro/page-document/outline';
import { describe, expect, it } from 'vitest';
import { PAGE_LANGUAGES, PAGE_TEMPLATES } from '../src/rules';
import { templateDocument } from '../src/templates';

describe('page templates (mockup PagesList, ADR 0027)', () => {
  for (const template of PAGE_TEMPLATES) {
    for (const language of PAGE_LANGUAGES) {
      it(`${template} in ${language} passes the save check, titled with the page's name`, () => {
        const document = templateDocument(template, language, 'Moja strona');
        const check = validateDocument(document);
        expect(check.ok ? [] : check.problems).toEqual([]);
        expect(document.root.props.title).toBe('Moja strona');
      });
    }
  }

  it.each(['sales', 'signup', 'about'] as const)(
    '%s has one h1 and no skipped heading level',
    (template) => {
      const { warnings } = headingOutline(templateDocument(template, 'pl', 'x'));
      expect(warnings).toEqual([]);
    },
  );

  it('gives the sign-up page its product’s title and a form', () => {
    const draft = JSON.stringify(templateDocument('signup', 'pl', 'x', 'Checklista'));
    expect(draft).toContain('"text":"Checklista"');
    expect(draft).toContain('"type":"SignUp"');
  });

  it('starts a blank page empty', () => {
    expect(templateDocument('blank', 'en', 'x').content).toEqual([]);
  });
});
