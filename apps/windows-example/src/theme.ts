import { useColorScheme } from 'nitro-ui-renderer'

/** The example's colors. The card follows the app's light or dark appearance; the self-test checks it does. */
export interface ExampleTheme {
  isDark: boolean
  canvas: string
  card: string
  border: string
  chip: string
  countBackground: string
  countText: string
  textStrong: string
  textSecondary: string
  textMuted: string
}

export const lightTheme: ExampleTheme = {
  isDark: false,
  canvas: '#f3f5f9',
  card: '#ffffff',
  border: '#d7deea',
  chip: '#e2e8f0',
  countBackground: '#eef2ff',
  countText: '#1e3a8a',
  textStrong: '#0f172a',
  textSecondary: '#334155',
  textMuted: '#475569',
}

export const darkTheme: ExampleTheme = {
  isDark: true,
  canvas: '#0f172a',
  card: '#1e293b',
  border: '#334155',
  chip: '#334155',
  countBackground: '#312e81',
  countText: '#e0e7ff',
  textStrong: '#f8fafc',
  textSecondary: '#cbd5e1',
  textMuted: '#94a3b8',
}

export function useExampleTheme(): ExampleTheme {
  return useColorScheme() === 'dark' ? darkTheme : lightTheme
}
