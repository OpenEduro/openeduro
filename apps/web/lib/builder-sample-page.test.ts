import { validateDocument } from '@openeduro/page-document/document';
import { describe, expect, it } from 'vitest';
import sample from '../app/(core)/dev/builder/sample-page.json';

describe('the sandbox’s sample page', () => {
  it('passes the check the pages module runs on save', () => {
    const check = validateDocument(sample);
    expect(check.ok ? [] : check.problems).toEqual([]);
  });
});
