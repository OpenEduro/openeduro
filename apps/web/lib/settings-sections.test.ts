import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../messages/en.json';
import pl from '../messages/pl.json';
import { settingsMenu, type SettingsSection } from './settings-sections';

const MESSAGES = { pl: { web: pl }, en: { web: en } };

/** What the settings layout shows: the texts of the menu, in order. */
function labels(sections: readonly SettingsSection[], locale: 'pl' | 'en'): string[] {
  const t = createTranslator({ locale, messages: MESSAGES[locale] });
  return sections.map((section) => t(section.labelKey as Parameters<typeof t>[0]));
}

const EXTRA: SettingsSection[] = [
  { href: '/admin/settings/zebra', labelKey: 'extra.zebra', managersOnly: false },
  { href: '/admin/settings/apple', labelKey: 'extra.apple', managersOnly: true },
];

describe('settingsMenu', () => {
  it('lists every section for owners and admins', () => {
    const menu = settingsMenu(true, []);

    expect(labels(menu, 'pl')).toEqual([
      'Marka i wygląd',
      'Płatności i faktury',
      'Regulamin i zgody',
      'Integracje',
      'Wideo',
      'Dane i RODO',
    ]);
    expect(labels(menu, 'en')).toEqual([
      'Brand and look',
      'Payments and invoices',
      'Terms and consents',
      'Integrations',
      'Video',
      'Data and privacy',
    ]);
    expect(menu.map((section) => section.href)).toEqual([
      '/admin/settings/brand',
      '/admin/settings/payments',
      '/admin/settings/legal',
      '/admin/settings/integrations',
      '/admin/settings/video',
      '/admin/settings/data',
    ]);
  });

  it('leaves out what only owners and admins manage for other staff', () => {
    const menu = settingsMenu(false, []);

    expect(labels(menu, 'pl')).toEqual(['Płatności i faktury', 'Wideo', 'Dane i RODO']);
    expect(labels(menu, 'en')).toEqual(['Payments and invoices', 'Video', 'Data and privacy']);
  });

  it('puts added sections after its own, in the given order', () => {
    expect(settingsMenu(true, EXTRA)).toEqual([...settingsMenu(true, []), ...EXTRA]);
  });

  it('shows other staff only the added sections that are for everyone', () => {
    expect(settingsMenu(false, EXTRA)).toEqual([...settingsMenu(false, []), EXTRA[0]]);
  });
});
