export interface DemoTheme {
  isDark: boolean
  canvasBg: string
  cardBg: string
  cardBorder: string
  subtleBg: string
  hoverBg: string
  pressedBg: string
  textPrimary: string
  textSecondary: string
  textTertiary: string
  accent: string
  accentSoft: string
  success: string
  successSoft: string
  warning: string
  inputBg: string
  inputBorder: string
  separator: string
}

export const lightTheme: DemoTheme = {
  isDark: false,
  canvasBg: '#f5f6f8',
  cardBg: '#ffffff',
  cardBorder: '#0f172a16',
  subtleBg: '#eef1f6',
  hoverBg: '#0f172a0d',
  pressedBg: '#0f172a18',
  textPrimary: '#111827',
  textSecondary: '#4b5563',
  textTertiary: '#6b7280',
  accent: '#007aff',
  accentSoft: '#007aff1a',
  success: '#16a34a',
  successSoft: '#16a34a1a',
  warning: '#d97706',
  inputBg: '#f8fafc',
  inputBorder: '#cbd5e1',
  separator: '#e5e7eb',
}

export const darkTheme: DemoTheme = {
  isDark: true,
  canvasBg: '#16181d',
  cardBg: '#1f2229',
  cardBorder: '#ffffff16',
  subtleBg: '#282c36',
  hoverBg: '#ffffff12',
  pressedBg: '#ffffff20',
  textPrimary: '#f3f4f6',
  textSecondary: '#b4bcc8',
  textTertiary: '#858e9d',
  accent: '#0a84ff',
  accentSoft: '#0a84ff26',
  success: '#34d399',
  successSoft: '#34d39924',
  warning: '#fbbf24',
  inputBg: '#14161b',
  inputBorder: '#383e4a',
  separator: '#ffffff14',
}

export function getDemoTheme(colorScheme: 'light' | 'dark'): DemoTheme {
  if (colorScheme === 'dark') {
    return darkTheme
  }
  return lightTheme
}
