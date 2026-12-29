import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DesktopApp,
  DesktopMenu,
  SegmentedControl,
  useDesktopInteraction,
  type DesktopInteractionOptions,
  type SegmentedSegment,
} from 'nitro-ui-desktop'
import { createSplitNavigator, NavigationContainer } from 'nitro-ui-navigation'
import {
  Appearance,
  Image,
  TapGestureRecognizer,
  Text,
  TextInput,
  useColorScheme,
  View,
  type ColorSchemeOverride,
  type ViewRef,
} from 'nitro-ui-renderer'
import composerIcon from './assets/composer.svg'
import desktopIcon from './assets/desktop.svg'
import glassIcon from './assets/glass.svg'
import inboxIcon from './assets/inbox.svg'
import { DesktopScreen } from './screens/DesktopScreen'
import { InputScreen } from './screens/InputScreen'
import { glassScreenTitle, LiquidGlassScreen } from './screens/LiquidGlassScreen'
import { ListScreen } from './screens/ListScreen'
import { getDemoTheme, type DemoTheme } from './theme'

type ScreenId = 'list' | 'glass' | 'input' | 'desktop'

type LabSplitParams = {
  Sidebar: undefined
  Detail: undefined
}

const Split = createSplitNavigator<LabSplitParams>()

/** The screens the Windows app shows. The macOS app has two more: Overview and Controls. */
const screens: readonly { id: ScreenId; title: string; icon: typeof inboxIcon; badge?: string }[] = [
  { id: 'list', title: 'Inbox', icon: inboxIcon, badge: '100k' },
  { id: 'glass', title: glassScreenTitle, icon: glassIcon },
  { id: 'input', title: 'Composer', icon: composerIcon },
  { id: 'desktop', title: 'Desktop', icon: desktopIcon },
]

const appearanceModes: readonly ColorSchemeOverride[] = ['light', 'dark', 'auto']
const appearanceSegments: SegmentedSegment[] = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'auto', label: 'System' },
]

/** A tap recognizer that always calls the latest `onTap`, so a render doesn't replace it under a press. */
function useTap(onTap: () => void) {
  const latest = useRef(onTap)
  latest.current = onTap
  return useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      latest.current()
    }
    return [tap]
  }, [])
}

/** Hover, keyboard focus, and Enter or Space for a view that acts as a button. */
function usePress(onPress: () => void) {
  const ref = useRef<ViewRef | null>(null)
  const [hovered, setHovered] = useState(false)
  // As in other Windows apps, a click doesn't leave a focus ring behind: only the keyboard shows one.
  const [clicked, setClicked] = useState(false)
  const options: DesktopInteractionOptions = {
    focusable: true,
    showsFocusRing: !hovered && !clicked,
    onHoverChange: setHovered,
    onFocusChange: (focused) => {
      if (!focused) {
        setClicked(false)
      }
    },
    onKeyDown: (event) => {
      setClicked(false)
      if (event.key !== '\r' && event.key !== ' ') {
        return false
      }
      if (!event.isRepeat) {
        onPress()
      }
      return true
    },
  }
  useDesktopInteraction(ref, options)
  const gestures = useTap(() => {
    setClicked(true)
    onPress()
  })
  return { ref: ref, hovered: hovered, gestures: gestures }
}

function SidebarItem({
  title,
  icon,
  badge,
  selected,
  theme,
  onSelect,
}: {
  title: string
  icon: typeof inboxIcon
  badge?: string
  selected: boolean
  theme: DemoTheme
  onSelect: () => void
}) {
  const { ref, hovered, gestures } = usePress(onSelect)
  return (
    <View
      ref={ref}
      gestureRecognizers={gestures}
      style={{ background: selected ? theme.pressedBg : hovered ? theme.hoverBg : '#00000000', cornerRadius: 5 }}
      layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, height: 36, paddingRight: 12 }}
    >
      <View
        style={{ background: selected ? theme.accent : '#00000000', cornerRadius: 1.5 }}
        layout={{ width: 3, height: 16 }}
      />
      <Image image={icon} style={{ tintColor: theme.textPrimary }} layout={{ width: 16, height: 16 }} />
      <Text fontSize={14} color={theme.textPrimary} layout={{ flex: 1 }}>
        {title}
      </Text>
      {badge !== undefined ? (
        <Text fontSize={12} color={theme.textSecondary}>
          {badge}
        </Text>
      ) : null}
    </View>
  )
}

export function App() {
  const theme = getDemoTheme(useColorScheme())
  const [activeScreen, setActiveScreen] = useState<ScreenId>('list')
  const [appearanceMode, setAppearanceMode] = useState<ColorSchemeOverride>('auto')
  const [searchQuery, setSearchQuery] = useState('')
  // A new key gives the uncontrolled search field a new, empty text.
  const [searchKey, setSearchKey] = useState(0)
  const [reducedMotion] = useState(() => DesktopApp.isReducedMotionEnabled())

  const applyAppearance = useCallback((next: ColorSchemeOverride) => {
    setAppearanceMode(next)
    Appearance.setColorScheme(next)
  }, [])

  const clearSearch = useCallback(() => {
    setSearchQuery('')
    setSearchKey((key) => key + 1)
  }, [])

  const installAppMenus = useCallback(() => {
    DesktopMenu.setApplicationMenu(
      [
        {
          id: 'view-menu',
          label: 'View',
          submenu: [
            ...screens.map((screen, index) => ({
              id: `view-${screen.id}`,
              label: screen.title,
              shortcut: `Ctrl+${index + 1}`,
              onClick: () => {
                setActiveScreen(screen.id)
              },
            })),
            { id: 'view-sep', type: 'separator' as const },
            ...appearanceModes.map((mode, index) => ({
              id: `view-appearance-${mode}`,
              label: `${appearanceSegments[index]?.label} Appearance`,
              onClick: () => {
                applyAppearance(mode)
              },
            })),
          ],
        },
      ],
      { mergeDefaultEditMenu: true },
    )
  }, [applyAppearance])

  useEffect(() => {
    installAppMenus()
  }, [installAppMenus])

  const sidebar = (
    <View layout={{ flex: 1, padding: 8, gap: 4 }}>
      <TextInput
        key={searchKey}
        placeholder="Search inbox"
        onTextChanged={(change) => {
          setSearchQuery(change.text)
          setActiveScreen('list')
        }}
        layout={{ height: 34, marginBottom: 8 }}
      />
      {screens.map((screen) => (
        <SidebarItem
          key={screen.id}
          title={screen.title}
          icon={screen.icon}
          badge={screen.badge}
          selected={screen.id === activeScreen}
          theme={theme}
          onSelect={() => {
            setActiveScreen(screen.id)
          }}
        />
      ))}
      <View layout={{ flex: 1 }} />
      <SegmentedControl
        segments={appearanceSegments}
        selectedIndex={appearanceModes.indexOf(appearanceMode)}
        onSelect={(index) => {
          applyAppearance(appearanceModes[index] ?? 'auto')
        }}
      />
    </View>
  )

  return (
    <NavigationContainer>
      <Split.Navigator initialRouteName="Detail" sidebarWidth={232} minimumSidebarWidth={200} minimumDetailWidth={420}>
        <Split.Screen name="Sidebar" options={{ title: 'Desktop Lab' }}>
          {() => sidebar}
        </Split.Screen>
        {/* No title: every screen has its own heading. The bar holds the sidebar button. */}
        <Split.Screen name="Detail" options={{ title: '' }}>
          {() => (
            <View style={{ background: theme.canvasBg }} layout={{ flex: 1 }}>
              {activeScreen === 'list' ? (
                <ListScreen theme={theme} searchQuery={searchQuery} onClearSearch={clearSearch} />
              ) : null}
              {activeScreen === 'glass' ? <LiquidGlassScreen theme={theme} reducedMotion={reducedMotion} /> : null}
              {activeScreen === 'input' ? <InputScreen theme={theme} /> : null}
              {activeScreen === 'desktop' ? (
                <DesktopScreen
                  theme={theme}
                  onSelectScreen={setActiveScreen}
                  onRestoreAppMenu={installAppMenus}
                />
              ) : null}
            </View>
          )}
        </Split.Screen>
      </Split.Navigator>
    </NavigationContainer>
  )
}
