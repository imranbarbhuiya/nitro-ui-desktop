import { useEffect, useState } from 'react'
import { DesktopApp } from 'nitro-ui-desktop'
import {
  Appearance,
  Text,
  useColorScheme,
  useRootContext,
  View,
  type ColorSchemeOverride,
} from 'nitro-ui-renderer'
import { DemoButton, SidebarNavItem } from './components/DemoPrimitives'
import { DesktopScreen } from './screens/DesktopScreen'
import { HomeScreen } from './screens/HomeScreen'
import { InputScreen } from './screens/InputScreen'
import { LiquidGlassScreen } from './screens/LiquidGlassScreen'
import { ListScreen } from './screens/ListScreen'
import { getDemoTheme } from './theme'

type ScreenId = 'home' | 'glass' | 'list' | 'input' | 'desktop'

interface NavItem {
  id: ScreenId
  title: string
  symbol: string
  key: string
  shortcut: string
}

const navItems: readonly NavItem[] = [
  { id: 'home', title: 'Home', symbol: 'house.fill', key: '1', shortcut: '⌘1' },
  { id: 'glass', title: 'Liquid Glass', symbol: 'sparkles', key: '2', shortcut: '⌘2' },
  { id: 'list', title: 'List', symbol: 'list.bullet.rectangle', key: '3', shortcut: '⌘3' },
  { id: 'input', title: 'Input', symbol: 'text.cursor', key: '4', shortcut: '⌘4' },
  { id: 'desktop', title: 'Desktop', symbol: 'macwindow.on.rectangle', key: '5', shortcut: '⌘5' },
]

export function App() {
  const controller = useRootContext()
  const systemScheme = useColorScheme()
  const [appearanceMode, setAppearanceMode] = useState<ColorSchemeOverride>('auto')
  const [activeScreen, setActiveScreen] = useState<ScreenId>('home')
  const [reducedMotion] = useState<boolean>(() => DesktopApp.isReducedMotionEnabled())

  const theme = getDemoTheme(systemScheme)

  useEffect(() => {
    const subscriptions = navItems.map((item) =>
      controller.addOnKeyPressedListener(item.key, ['command'], () => {
        setActiveScreen(item.id)
      }),
    )
    return () => {
      for (const sub of subscriptions) {
        sub.remove()
      }
    }
  }, [controller])

  const applyAppearance = (next: ColorSchemeOverride) => {
    setAppearanceMode(next)
    Appearance.setColorScheme(next)
  }

  return (
    <View layout={{ flex: 1, flexDirection: 'row' }}>
      {/* Translucent native macOS sidebar column over NSVisualEffectView(.sidebar) */}
      <View
        style={{ background: theme.sidebarTint }}
        layout={{
          width: 224,
          paddingTop: 46,
          paddingBottom: 16,
          paddingHorizontal: 12,
          justifyContent: 'space-between',
          flexShrink: 0,
        }}
      >
        <View layout={{ gap: 16 }}>
          <View layout={{ paddingHorizontal: 10, gap: 2 }}>
            <Text fontSize={14} fontWeight="bold" color={theme.textPrimary}>
              Desktop Lab
            </Text>
            <Text fontSize={11} color={theme.textTertiary}>
              AppKit · v0.3.0
            </Text>
          </View>

          <View layout={{ gap: 4 }}>
            {navItems.map((item) => (
              <SidebarNavItem
                key={item.id}
                title={item.title}
                symbol={item.symbol}
                shortcut={item.shortcut}
                active={activeScreen === item.id}
                theme={theme}
                onSelect={() => {
                  setActiveScreen(item.id)
                }}
              />
            ))}
          </View>
        </View>

        <View layout={{ gap: 10, paddingHorizontal: 4 }}>
          <View style={{ background: theme.sidebarDivider }} layout={{ height: 1 }} />
          <View layout={{ gap: 6 }}>
            <Text fontSize={11} fontWeight="medium" color={theme.textTertiary}>
              Appearance
            </Text>
            <View layout={{ flexDirection: 'row', gap: 4 }}>
              <View layout={{ flex: 1 }}>
                <DemoButton
                  label="Light"
                  compact={true}
                  active={appearanceMode === 'light'}
                  theme={theme}
                  onPress={() => {
                    applyAppearance('light')
                  }}
                />
              </View>
              <View layout={{ flex: 1 }}>
                <DemoButton
                  label="Dark"
                  compact={true}
                  active={appearanceMode === 'dark'}
                  theme={theme}
                  onPress={() => {
                    applyAppearance('dark')
                  }}
                />
              </View>
            </View>
            <DemoButton
              label="Match System"
              compact={true}
              active={appearanceMode === 'auto'}
              theme={theme}
              onPress={() => {
                applyAppearance('auto')
              }}
            />
          </View>
          <Text fontSize={10} color={theme.textTertiary}>
            Unofficial experiment built on NitroUI
          </Text>
        </View>
      </View>

      {/* Hairline divider between translucent sidebar and content canvas */}
      <View style={{ background: theme.sidebarDivider }} layout={{ width: 1 }} />

      {/* Main content canvas */}
      <View
        style={{ background: theme.canvasBg }}
        layout={{ flex: 1, paddingTop: 14, overflow: 'hidden' }}
      >
        {activeScreen === 'home' ? (
          <HomeScreen theme={theme} reducedMotion={reducedMotion} />
        ) : null}
        {activeScreen === 'glass' ? (
          <LiquidGlassScreen theme={theme} reducedMotion={reducedMotion} />
        ) : null}
        {activeScreen === 'list' ? <ListScreen theme={theme} /> : null}
        {activeScreen === 'input' ? <InputScreen theme={theme} /> : null}
        {activeScreen === 'desktop' ? (
          <DesktopScreen
            theme={theme}
            onSelectScreen={(id) => {
              setActiveScreen(id)
            }}
          />
        ) : null}
      </View>
    </View>
  )
}
