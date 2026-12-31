import {
  BRAND_SETTINGS_PATH,
  INTEGRATIONS_SETTINGS_PATH,
  LEGAL_SETTINGS_PATH,
} from './settings-paths';

/** An entry of the settings menu. */
export interface SettingsSection {
  href: string;
  /** Full key of its text, e.g. `web.settings.sections.data` or `<module>.<key>`. */
  labelKey: string;
  /** Listed only for owners and admins. This hides the entry; the page still checks the role itself. */
  managersOnly: boolean;
}

/** Only sections that exist are listed, in the mockups' order; team and the rest join with their modules (PLAN 1.7). */
const SECTIONS: readonly SettingsSection[] = [
  {
    href: BRAND_SETTINGS_PATH,
    labelKey: 'web.settings.sections.brand',
    managersOnly: true,
  },
  {
    href: '/admin/settings/payments',
    labelKey: 'web.settings.sections.payments',
    managersOnly: false,
  },
  {
    href: LEGAL_SETTINGS_PATH,
    labelKey: 'web.settings.sections.legal',
    managersOnly: true,
  },
  {
    href: INTEGRATIONS_SETTINGS_PATH,
    labelKey: 'web.settings.sections.integrations',
    managersOnly: true,
  },
  {
    href: '/admin/settings/video',
    labelKey: 'web.settings.sections.video',
    managersOnly: false,
  },
  {
    href: '/admin/settings/data',
    labelKey: 'web.settings.sections.data',
    managersOnly: false,
  },
];

/** The settings menu of one person: the app's own sections, then the `extra` ones of `panel-extensions.tsx`. */
export function settingsMenu(
  canManage: boolean,
  extra: readonly SettingsSection[],
): SettingsSection[] {
  return [...SECTIONS, ...extra].filter((section) => canManage || !section.managersOnly);
}
