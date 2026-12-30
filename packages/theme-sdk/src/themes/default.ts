import { defineTheme } from '../theme';

/** The design system's own light look. */
export const defaultTheme = defineTheme({
  id: 'default',
  name: 'Default',
  version: '1.0.0',
  sdk: '1.0.0',
  colors: {
    primary: '#4F46E5',
    primaryHover: '#4338CA',
    primaryActive: '#3730A3',
    primaryForeground: '#FFFFFF',
    textPrimary: '#0F172A',
    textSecondary: '#475569',
    background: '#F8FAFC',
    surface: '#FFFFFF',
    surfaceMuted: '#F1F5F9',
    accent: '#EEF2FF',
    accentForeground: '#4338CA',
    border: '#E2E8F0',
    borderStrong: '#CBD5E1',
    controlBorder: '#64748B',
    ring: '#4F46E5',
    dangerForeground: '#991B1B',
  },
  fonts: { body: 'system', heading: 'system' },
  radius: { sm: 6, md: 8, lg: 12 },
  space: 16,
  buttonShadow: 'none',
});
