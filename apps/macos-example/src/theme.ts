import { useColorScheme } from 'nitro-ui-renderer'

/**
 * Neutral colors for the gallery chrome, cards, and text.
 * Native AppKit controls follow the app's appearance, so the NitroUI surfaces they sit on must too.
 */
export interface ExampleTheme {
  isDark: boolean
  canvas: string
  surface: string
  surfaceSubtle: string
  border: string
  chip: string
  textStrong: string
  text: string
  textSecondary: string
  textMuted: string
}

const lightTheme: ExampleTheme = {
  isDark: false,
  canvas: '#f3f5f9',
  surface: '#ffffff',
  surfaceSubtle: '#f8fafc',
  border: '#d7deea',
  chip: '#e2e8f0',
  textStrong: '#0f172a',
  text: '#1e293b',
  textSecondary: '#334155',
  textMuted: '#475569',
}

const darkTheme: ExampleTheme = {
  isDark: true,
  canvas: '#0f172a',
  surface: '#1e293b',
  surfaceSubtle: '#172033',
  border: '#334155',
  chip: '#334155',
  textStrong: '#f8fafc',
  text: '#e2e8f0',
  textSecondary: '#cbd5e1',
  textMuted: '#94a3b8',
}

export function useExampleTheme(): ExampleTheme {
  return useColorScheme() === 'dark' ? darkTheme : lightTheme
}
