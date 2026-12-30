import { createContext } from 'react';
import type { ThemeColors } from '../theme';

/** The theme the edited page is shown in (ADR 0040): its stylesheet, and its colours for swatches and contrast. */
export interface EditorTheme {
  id: string;
  css: string;
  colors: ThemeColors;
}

/** Null for a lesson's content and the sandbox, which keep the design system's colours. */
export const EditorThemeContext = createContext<EditorTheme | null>(null);
