import { defineTheme } from '../theme';

/** Warm and educational: serif headings on cream, round corners. */
export const warmTheme = defineTheme({
  id: 'warm',
  name: 'Warm',
  version: '1.0.0',
  sdk: '1.0.0',
  colors: {
    primary: '#C2410C',
    primaryHover: '#9A3412',
    primaryActive: '#7C2D12',
    primaryForeground: '#FFFFFF',
    textPrimary: '#292524',
    textSecondary: '#57534E',
    background: '#FFF7ED',
    surface: '#FFFFFF',
    surfaceMuted: '#FEF3E7',
    accent: '#FFEDD5',
    accentForeground: '#9A3412',
    border: '#EBDCCB',
    borderStrong: '#D6C3AE',
    controlBorder: '#78716C',
    ring: '#C2410C',
    dangerForeground: '#991B1B',
  },
  fonts: { body: 'system', heading: 'serif' },
  radius: { sm: 10, md: 14, lg: 20 },
  space: 20,
  buttonShadow: 'sm',
  blocks: [
    {
      name: 'Callout',
      label: { pl: 'Wyróżnienie', en: 'Callout' },
      fields: {
        title: { kind: 'text', label: { pl: 'Tytuł', en: 'Title' } },
        text: { kind: 'textarea', label: { pl: 'Tekst', en: 'Text' } },
      },
    },
  ],
});
