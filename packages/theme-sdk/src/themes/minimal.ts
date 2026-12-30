import { defineTheme } from '../theme';

/** Modern and quiet: teal, straight corners, more air. */
export const minimalTheme = defineTheme({
  id: 'minimal',
  name: 'Minimal',
  version: '1.0.0',
  sdk: '1.0.0',
  colors: {
    primary: '#0F766E',
    primaryHover: '#115E59',
    primaryActive: '#134E4A',
    primaryForeground: '#FFFFFF',
    textPrimary: '#134E4A',
    textSecondary: '#3F5F5C',
    background: '#F0FDFA',
    surface: '#FFFFFF',
    surfaceMuted: '#E6F7F3',
    accent: '#CCFBF1',
    accentForeground: '#115E59',
    border: '#CFE5E1',
    borderStrong: '#A7CBC5',
    controlBorder: '#5B7672',
    ring: '#0F766E',
    dangerForeground: '#991B1B',
  },
  fonts: { body: 'system', heading: 'system' },
  radius: { sm: 0, md: 2, lg: 4 },
  space: 24,
  buttonShadow: 'none',
});
