import { useColorScheme } from 'nitro-ui-renderer'

export interface AppTheme {
  isDark: boolean
  canvas: string
  card: string
  cardBorder: string
  subtle: string
  text: string
  textMuted: string
  accent: string
  accentSoft: string
  accentText: string
  success: string
  successSoft: string
}

const lightTheme: AppTheme = {
  isDark: false,
  canvas: '#f4f6f9',
  card: '#ffffff',
  cardBorder: '#0f172a18',
  subtle: '#e9edf4',
  text: '#111827',
  textMuted: '#526071',
  accent: '#007aff',
  accentSoft: '#007aff1a',
  accentText: '#ffffff',
  success: '#15803d',
  successSoft: '#16a34a1a',
}

const darkTheme: AppTheme = {
  isDark: true,
  canvas: '#14171d',
  card: '#1e222b',
  cardBorder: '#ffffff1a',
  subtle: '#282d38',
  text: '#f3f4f6',
  textMuted: '#a6b0bf',
  accent: '#0a84ff',
  accentSoft: '#0a84ff26',
  accentText: '#ffffff',
  success: '#34d399',
  successSoft: '#34d39924',
}

export function useAppTheme(): AppTheme {
  return useColorScheme() === 'dark' ? darkTheme : lightTheme
}
