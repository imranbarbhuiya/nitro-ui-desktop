export interface DemoTheme {
  isDark: boolean
  canvasBg: string
  sidebarTint: string
  sidebarDivider: string
  cardBg: string
  cardElevatedBg: string
  cardBorder: string
  subtleBg: string
  hoverBg: string
  pressedBg: string
  activeSidebarBg: string
  activeSidebarText: string
  textPrimary: string
  textSecondary: string
  textTertiary: string
  accent: string
  accentHover: string
  accentPressed: string
  accentSoft: string
  accentText: string
  success: string
  successSoft: string
  warning: string
  warningSoft: string
  danger: string
  dangerSoft: string
  inputBg: string
  inputBorder: string
  separator: string
}

export const lightTheme: DemoTheme = {
  isDark: false,
  canvasBg: '#f5f6f8',
  sidebarTint: '#eef1f628',
  sidebarDivider: '#0f172a18',
  cardBg: '#ffffff',
  cardElevatedBg: '#ffffff',
  cardBorder: '#0f172a16',
  subtleBg: '#eef1f6',
  hoverBg: '#0f172a0d',
  pressedBg: '#0f172a18',
  activeSidebarBg: '#007aff20',
  activeSidebarText: '#0063d1',
  textPrimary: '#111827',
  textSecondary: '#4b5563',
  textTertiary: '#6b7280',
  accent: '#007aff',
  accentHover: '#0066d6',
  accentPressed: '#0054b3',
  accentSoft: '#007aff1a',
  accentText: '#ffffff',
  success: '#16a34a',
  successSoft: '#16a34a1a',
  warning: '#d97706',
  warningSoft: '#d977061a',
  danger: '#dc2626',
  dangerSoft: '#dc26261a',
  inputBg: '#f8fafc',
  inputBorder: '#cbd5e1',
  separator: '#e5e7eb',
}

export const darkTheme: DemoTheme = {
  isDark: true,
  canvasBg: '#16181d',
  sidebarTint: '#11131830',
  sidebarDivider: '#ffffff14',
  cardBg: '#1f2229',
  cardElevatedBg: '#252932',
  cardBorder: '#ffffff16',
  subtleBg: '#282c36',
  hoverBg: '#ffffff12',
  pressedBg: '#ffffff20',
  activeSidebarBg: '#0a84ff33',
  activeSidebarText: '#64b5ff',
  textPrimary: '#f3f4f6',
  textSecondary: '#b4bcc8',
  textTertiary: '#858e9d',
  accent: '#0a84ff',
  accentHover: '#3096ff',
  accentPressed: '#006ee0',
  accentSoft: '#0a84ff26',
  accentText: '#ffffff',
  success: '#34d399',
  successSoft: '#34d39924',
  warning: '#fbbf24',
  warningSoft: '#fbbf2424',
  danger: '#f87171',
  dangerSoft: '#f8717124',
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
