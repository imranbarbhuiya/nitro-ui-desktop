import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DesktopApp,
  DesktopMenu,
  SourceList,
  WindowToolbar,
  type SourceListItem,
  type ToolbarItemConfig,
} from 'nitro-ui-desktop'
import {
  createSplitNavigator,
  NavigationContainer,
  useSplitView,
  type SplitNavigationProp,
} from 'nitro-ui-navigation'
import {
  Appearance,
  Text,
  useColorScheme,
  useRootContext,
  useSafeAreaInsets,
  View,
  type ColorSchemeOverride,
} from 'nitro-ui-renderer'
import { isCaptureRun, showNativeAboutPanel } from './host'
import { CaptureStageScreen } from './screens/CaptureStageScreen'
import { ControlsScreen } from './screens/ControlsScreen'
import { DesktopScreen } from './screens/DesktopScreen'
import { HomeScreen } from './screens/HomeScreen'
import { InputScreen } from './screens/InputScreen'
import { LiquidGlassScreen } from './screens/LiquidGlassScreen'
import { formatMatchCount, ListScreen } from './screens/ListScreen'
import { getDemoTheme, type DemoTheme } from './theme'

/** `'captures'` is the capture run's control stage. It has no sidebar item, menu item or shortcut in a normal run. */
type ScreenId = 'home' | 'list' | 'controls' | 'glass' | 'input' | 'desktop' | 'captures'

type LabSplitParams = {
  Sidebar: undefined
  Detail: { screen: ScreenId }
}

const Split = createSplitNavigator<LabSplitParams>()

const screenTitles: Record<ScreenId, string> = {
  home: 'Overview',
  list: 'Inbox',
  controls: 'Controls',
  glass: 'Liquid Glass',
  input: 'Composer',
  desktop: 'Desktop',
  captures: 'Controls',
}

const screenOrder: readonly { id: ScreenId; key: string }[] = [
  { id: 'home', key: '1' },
  { id: 'list', key: '2' },
  { id: 'controls', key: '3' },
  { id: 'glass', key: '4' },
  { id: 'input', key: '5' },
  { id: 'desktop', key: '6' },
]

function SidebarView({
  navigation,
  activeScreen,
  inboxBadge,
  onSelectScreen,
  onBindSplitActions,
}: {
  navigation: SplitNavigationProp<LabSplitParams, 'Sidebar'>
  activeScreen: ScreenId
  inboxBadge: string
  onSelectScreen: (screen: ScreenId) => void
  onBindSplitActions: (actions: {
    navigateTo: (screen: ScreenId) => void
    toggleSidebar: () => void
    toggleInspector: () => void
  }) => void
}) {
  const splitView = useSplitView()
  const safeAreaInsets = useSafeAreaInsets()

  const navigateTo = useCallback(
    (screen: ScreenId) => {
      onSelectScreen(screen)
      navigation.showDetail('Detail', { screen: screen })
    },
    [navigation, onSelectScreen],
  )

  useEffect(() => {
    onBindSplitActions({
      navigateTo: navigateTo,
      toggleSidebar: () => {
        if (splitView.displayMode === 'detailOnly') {
          splitView.showSidebar()
        } else {
          splitView.hideSidebar()
        }
      },
      toggleInspector: () => {
        if (splitView.isInspectorVisible) {
          splitView.hideInspector()
        } else {
          splitView.showInspector()
        }
      },
    })
  }, [navigateTo, onBindSplitActions, splitView])

  const sidebarItems = useMemo<SourceListItem[]>(
    () => [
      { id: 'sec-workspace', label: 'Workspace', isSection: true },
      { id: 'home', parentId: 'sec-workspace', label: 'Overview', symbolName: 'house' },
      { id: 'list', parentId: 'sec-workspace', label: 'Inbox', symbolName: 'tray', badge: inboxBadge },
      { id: 'controls', parentId: 'sec-workspace', label: 'Controls', symbolName: 'slider.horizontal.3' },
      { id: 'glass', parentId: 'sec-workspace', label: 'Liquid Glass', symbolName: 'sparkles' },
      { id: 'sec-tools', label: 'Tools', isSection: true },
      { id: 'input', parentId: 'sec-tools', label: 'Composer', symbolName: 'square.and.pencil' },
      { id: 'desktop', parentId: 'sec-tools', label: 'Desktop', symbolName: 'macwindow.on.rectangle' },
    ],
    [inboxBadge],
  )

  const topInset = Math.max(safeAreaInsets.top, 52)

  return (
    <View layout={{ flex: 1, paddingTop: topInset, paddingBottom: 10 }}>
      <SourceList
        items={sidebarItems}
        selectedId={activeScreen}
        accessibilityLabel="Navigation Sidebar"
        onSelect={(id) => {
          if (
            id === 'home' ||
            id === 'list' ||
            id === 'controls' ||
            id === 'glass' ||
            id === 'input' ||
            id === 'desktop'
          ) {
            navigateTo(id)
          }
        }}
        layout={{ flex: 1 }}
      />
    </View>
  )
}

function InspectorPanel({
  screen,
  theme,
  appearanceMode,
  searchQuery,
  matchCount,
}: {
  screen: ScreenId
  theme: DemoTheme
  appearanceMode: ColorSchemeOverride
  searchQuery: string
  matchCount: number
}) {
  const safeAreaInsets = useSafeAreaInsets()
  const topInset = Math.max(safeAreaInsets.top, 52)
  return (
    <View
      style={{ background: theme.canvasBg }}
      layout={{ flex: 1, paddingTop: topInset + 8, paddingHorizontal: 16, paddingBottom: 16, gap: 12 }}
    >
      <Text fontSize={14} fontWeight="bold" color={theme.textPrimary}>
        Inspector
      </Text>
      <View
        style={{ background: theme.cardBg, cornerRadius: 10, borderColor: theme.cardBorder }}
        layout={{ padding: 12, gap: 8, borderWidth: 1 }}
      >
        <Text fontSize={11} fontWeight="semibold" color={theme.textTertiary}>
          Active View
        </Text>
        <Text fontSize={13} fontWeight="semibold" color={theme.textPrimary}>
          {screenTitles[screen]}
        </Text>
        <Text fontSize={12} color={theme.textSecondary}>
          {`Appearance: ${appearanceMode}`}
        </Text>
        <Text fontSize={12} color={theme.textSecondary}>
          {searchQuery.trim() === ''
            ? `Inbox rows: ${matchCount.toLocaleString()}`
            : `Filtered matches: ${formatMatchCount(matchCount)}`}
        </Text>
      </View>
      <Text fontSize={11} color={theme.textTertiary}>
        Use the View menu or toolbar controls to switch screens, resize columns, or toggle the sidebar.
      </Text>
    </View>
  )
}

function DetailHost({
  screen,
  theme,
  reducedMotion,
  searchQuery,
  onClearSearch,
  onMatchCountChange,
  onSelectScreen,
  onRestoreAppMenu,
}: {
  screen: ScreenId
  theme: DemoTheme
  reducedMotion: boolean
  searchQuery: string
  onClearSearch: () => void
  onMatchCountChange: (count: number) => void
  onSelectScreen: (screen: ScreenId) => void
  onRestoreAppMenu: () => void
}) {
  const safeAreaInsets = useSafeAreaInsets()
  const topInset = Math.max(safeAreaInsets.top, 52)

  return (
    <View style={{ background: theme.canvasBg }} layout={{ flex: 1, paddingTop: topInset }}>
      {screen === 'home' ? (
        <HomeScreen
          theme={theme}
          reducedMotion={reducedMotion}
          onNavigate={(next) => {
            onSelectScreen(next)
          }}
        />
      ) : null}
      {screen === 'list' ? (
        <ListScreen
          theme={theme}
          searchQuery={searchQuery}
          onClearSearch={onClearSearch}
          onMatchCountChange={onMatchCountChange}
        />
      ) : null}
      {screen === 'controls' ? <ControlsScreen theme={theme} /> : null}
      {screen === 'glass' ? (
        <LiquidGlassScreen theme={theme} reducedMotion={reducedMotion} />
      ) : null}
      {screen === 'input' ? <InputScreen theme={theme} /> : null}
      {screen === 'captures' ? <CaptureStageScreen /> : null}
      {screen === 'desktop' ? (
        <DesktopScreen
          theme={theme}
          onSelectScreen={onSelectScreen}
          onRestoreAppMenu={onRestoreAppMenu}
        />
      ) : null}
    </View>
  )
}

export function App() {
  const controller = useRootContext()
  const systemScheme = useColorScheme()
  const [appearanceMode, setAppearanceMode] = useState<ColorSchemeOverride>('auto')
  const [activeScreen, setActiveScreen] = useState<ScreenId>('home')
  const [searchQuery, setSearchQuery] = useState('')
  const [inboxMatchCount, setInboxMatchCount] = useState(100_000)
  const [reducedMotion] = useState<boolean>(() => DesktopApp.isReducedMotionEnabled())

  const theme = getDemoTheme(systemScheme)

  const splitActionsRef = useRef({
    navigateTo: (_screen: ScreenId) => {},
    toggleSidebar: () => {},
    toggleInspector: () => {},
  })

  const applyAppearance = useCallback((next: ColorSchemeOverride) => {
    setAppearanceMode(next)
    Appearance.setColorScheme(next)
  }, [])

  const selectScreen = useCallback((screen: ScreenId) => {
    setActiveScreen(screen)
    splitActionsRef.current.navigateTo(screen)
  }, [])

  const installAppMenus = useCallback(() => {
    DesktopMenu.setApplicationMenu(
      [
        {
          id: 'app-menu',
          label: 'Desktop Lab',
          submenu: [
            { id: 'app-about', label: 'About Desktop Lab', onClick: showNativeAboutPanel },
            { id: 'app-sep-1', type: 'separator' },
            { id: 'app-hide', role: 'hide' },
            { id: 'app-hide-others', role: 'hideOthers' },
            { id: 'app-unhide', role: 'unhide' },
            { id: 'app-sep-2', type: 'separator' },
            { id: 'app-quit', role: 'quit' },
          ],
        },
        {
          id: 'view-menu',
          label: 'View',
          submenu: [
            {
              id: 'view-home',
              label: 'Overview',
              shortcut: 'Cmd+1',
              onClick: () => {
                selectScreen('home')
              },
            },
            {
              id: 'view-list',
              label: 'Inbox',
              shortcut: 'Cmd+2',
              onClick: () => {
                selectScreen('list')
              },
            },
            {
              id: 'view-controls',
              label: 'Controls',
              shortcut: 'Cmd+3',
              onClick: () => {
                selectScreen('controls')
              },
            },
            {
              id: 'view-glass',
              label: 'Liquid Glass',
              shortcut: 'Cmd+4',
              onClick: () => {
                selectScreen('glass')
              },
            },
            {
              id: 'view-input',
              label: 'Composer',
              shortcut: 'Cmd+5',
              onClick: () => {
                selectScreen('input')
              },
            },
            {
              id: 'view-desktop',
              label: 'Desktop',
              shortcut: 'Cmd+6',
              onClick: () => {
                selectScreen('desktop')
              },
            },
            { id: 'view-sep-1', type: 'separator' },
            {
              id: 'view-toggle-sidebar',
              label: 'Toggle Sidebar',
              shortcut: 'Cmd+Alt+S',
              onClick: () => {
                splitActionsRef.current.toggleSidebar()
              },
            },
            {
              id: 'view-toggle-inspector',
              label: 'Toggle Inspector',
              shortcut: 'Cmd+Alt+I',
              onClick: () => {
                splitActionsRef.current.toggleInspector()
              },
            },
            { id: 'view-sep-2', type: 'separator' },
            {
              id: 'view-appearance-light',
              label: 'Light Appearance',
              onClick: () => {
                applyAppearance('light')
              },
            },
            {
              id: 'view-appearance-dark',
              label: 'Dark Appearance',
              onClick: () => {
                applyAppearance('dark')
              },
            },
            {
              id: 'view-appearance-auto',
              label: 'Match System Appearance',
              onClick: () => {
                applyAppearance('auto')
              },
            },
            { id: 'view-sep-3', type: 'separator' },
            { id: 'view-fullscreen', role: 'toggleFullscreen' },
          ],
        },
        {
          id: 'window-menu',
          label: 'Window',
          submenu: [
            { id: 'window-minimize', role: 'minimize' },
            { id: 'window-zoom', role: 'zoom' },
            { id: 'window-sep-1', type: 'separator' },
            { id: 'window-close', role: 'close' },
            { id: 'window-sep-2', type: 'separator' },
            { id: 'window-front', role: 'front' },
          ],
        },
      ],
      { mergeDefaultEditMenu: true },
    )
  }, [applyAppearance, selectScreen])

  useEffect(() => {
    installAppMenus()
  }, [installAppMenus])

  useEffect(() => {
    const subscriptions = screenOrder.map((entry) =>
      controller.addOnKeyPressedListener(entry.key, ['command'], () => {
        selectScreen(entry.id)
      }),
    )
    if (isCaptureRun()) {
      // The capture run (`DemoAutopilot`) sends Cmd+0 to show the control stage.
      subscriptions.push(
        controller.addOnKeyPressedListener('0', ['command'], () => {
          selectScreen('captures')
        }),
      )
    }
    return () => {
      for (const sub of subscriptions) {
        sub.remove()
      }
    }
  }, [controller, selectScreen])

  const appearanceSegmentIndex =
    appearanceMode === 'light' ? 0 : appearanceMode === 'dark' ? 1 : 2

  const toolbarItems = useMemo<ToolbarItemConfig[]>(
    () => [
      {
        id: 'sidebar',
        kind: 'sidebarToggle',
        label: 'Sidebar',
        symbolName: 'sidebar.leading',
        tooltip: 'Toggle Sidebar',
      },
      {
        id: 'sidebar-sep',
        kind: 'sidebarTrackingSeparator',
      },
      {
        id: 'flex-1',
        kind: 'flexibleSpace',
      },
      {
        id: 'appearance',
        kind: 'segmented',
        label: 'Appearance',
        tooltip: 'Appearance',
        segments: [
          { id: 'light', symbolName: 'sun.max', tooltip: 'Light' },
          { id: 'dark', symbolName: 'moon.fill', tooltip: 'Dark' },
          { id: 'auto', symbolName: 'circle.lefthalf.filled', tooltip: 'System' },
        ],
        selectedSegmentIndex: appearanceSegmentIndex,
      },
      ...(activeScreen === 'list'
        ? [
            {
              id: 'search',
              kind: 'search' as const,
              label: 'Search',
              placeholder: 'Search inbox',
              searchValue: searchQuery,
            },
          ]
        : []),
    ],
    [activeScreen, appearanceSegmentIndex, searchQuery],
  )

  let toolbarSubtitle = 'Desktop Lab'
  if (activeScreen === 'list') {
    toolbarSubtitle =
      searchQuery.trim() === ''
        ? '100,000 rows'
        : `${formatMatchCount(inboxMatchCount)} matches`
  }

  const inboxBadge =
    searchQuery.trim() === '' ? '100k' : formatMatchCount(inboxMatchCount)

  return (
    <View layout={{ flex: 1 }}>
      <WindowToolbar
        title={screenTitles[activeScreen]}
        subtitle={toolbarSubtitle}
        toolbarStyle="unified"
        displayMode="iconOnly"
        items={toolbarItems}
        onSegmentSelect={(itemId, index) => {
          if (itemId === 'appearance') {
            if (index === 0) {
              applyAppearance('light')
            } else if (index === 1) {
              applyAppearance('dark')
            } else {
              applyAppearance('auto')
            }
          }
        }}
        onSearchChange={(itemId, text) => {
          if (itemId === 'search') {
            setSearchQuery(text)
            if (text.trim() !== '' && activeScreen !== 'list') {
              selectScreen('list')
            }
          }
        }}
        onSearchSubmit={(itemId, text) => {
          if (itemId === 'search') {
            setSearchQuery(text)
            if (activeScreen !== 'list') {
              selectScreen('list')
            }
          }
        }}
      />

      <NavigationContainer>
        <Split.Navigator
          initialRouteName="Detail"
          showsSidebarToggle={false}
          sidebarWidth={224}
          minimumSidebarWidth={180}
          maximumSidebarWidth={300}
          minimumDetailWidth={420}
          inspectorWidth={260}
          placeholder={
            <View style={{ background: theme.canvasBg }} layout={{ flex: 1, padding: 24 }}>
              <Text fontSize={14} color={theme.textSecondary}>
                Select an item from the sidebar.
              </Text>
            </View>
          }
        >
          <Split.Screen name="Sidebar" options={{ title: 'Desktop Lab' }}>
            {({ navigation }) => (
              <SidebarView
                navigation={navigation}
                activeScreen={activeScreen}
                inboxBadge={inboxBadge}
                onSelectScreen={setActiveScreen}
                onBindSplitActions={(actions) => {
                  splitActionsRef.current = actions
                }}
              />
            )}
          </Split.Screen>
          <Split.Screen
            name="Detail"
            // `DetailHost` switches screens itself, so every screen shares one route. A second route would remount it.
            getId={() => 'detail'}
            initialParams={{ screen: 'home' }}
            options={{
              title: screenTitles[activeScreen],
              inspectorTitle: 'Inspector',
              inspector: (
                <InspectorPanel
                  screen={activeScreen}
                  theme={theme}
                  appearanceMode={appearanceMode}
                  searchQuery={searchQuery}
                  matchCount={inboxMatchCount}
                />
              ),
            }}
          >
            {() => (
              <DetailHost
                screen={activeScreen}
                theme={theme}
                reducedMotion={reducedMotion}
                searchQuery={searchQuery}
                onClearSearch={() => {
                  setSearchQuery('')
                }}
                onMatchCountChange={setInboxMatchCount}
                onSelectScreen={selectScreen}
                onRestoreAppMenu={installAppMenus}
              />
            )}
          </Split.Screen>
        </Split.Navigator>
      </NavigationContainer>
    </View>
  )
}
