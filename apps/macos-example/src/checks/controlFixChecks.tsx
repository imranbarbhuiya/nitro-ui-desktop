import { useEffect, useRef, useState } from 'react'
import {
  ComboBox,
  createDesktopWindow,
  SegmentedControl,
  SourceList,
  useDesktopInteraction,
  WindowToolbar,
  type DesktopWindow,
  type SourceListItem,
} from 'nitro-ui-desktop'
import { createStackNavigator, NavigationContainer } from 'nitro-ui-navigation'
import { Text, View, type ViewRef } from 'nitro-ui-renderer'

/** What the control fixtures reported, read by the native self-test. */
const reported = {
  comboSubmits: [] as string[],
  selectedIndices: [] as number[][],
  contextMenuActions: [] as string[],
  secondaryClicks: [] as string[],
  focusChanges: [] as boolean[],
}

// Fixed widths, so the self-test knows where each segment is.
const segments = [
  { id: 'bold', label: 'B', width: 40 },
  { id: 'italic', label: 'I', width: 40 },
  { id: 'underline', label: 'U', width: 40 },
]

const sourceListItems: SourceListItem[] = [
  { id: 'library', label: 'Library', isSection: true },
  { id: 'inbox', parentId: 'library', label: 'Inbox' },
]

/** A focusable view with `onSecondaryClick`, for Control-clicks. */
function SecondaryClickCard() {
  const ref = useRef<ViewRef | null>(null)
  useDesktopInteraction(ref, {
    focusable: true,
    onFocusChange: (focused) => {
      reported.focusChanges.push(focused)
    },
    onSecondaryClick: (event) => {
      reported.secondaryClicks.push(`${event.button}${event.control ? '+control' : ''}`)
    },
  })
  return (
    <View ref={ref} layout={{ height: 44, padding: 12 }} style={{ background: 0xf5f5f7ff }}>
      <Text fontSize={12}>Control-click target</Text>
    </View>
  )
}

/** A Control-click target, a ComboBox that counts submits, a multi-select SegmentedControl, a disabled SourceList and a toolbar menu. */
function ControlFixesFixture() {
  const [combo, setCombo] = useState('')
  const [indices, setIndices] = useState<number[]>([1])
  return (
    <View layout={{ flex: 1, padding: 12, gap: 8 }}>
      <WindowToolbar
        items={[
          {
            id: 'more',
            kind: 'menu',
            label: 'More',
            navigational: true,
            menuItems: [{ id: 'archive', label: 'Archive' }],
          },
        ]}
      />
      <ComboBox
        value={combo}
        items={['apple', 'banana']}
        completes={false}
        onValueChange={setCombo}
        onSubmit={(value) => {
          reported.comboSubmits.push(value)
        }}
      />
      <SegmentedControl
        trackingMode="selectAny"
        segments={segments}
        selectedIndices={indices}
        layout={{ alignSelf: 'flex-start' }}
        onSelectedIndicesChange={(next) => {
          reported.selectedIndices.push(next)
          setIndices(next)
        }}
      />
      <SecondaryClickCard />
      <SourceList
        items={sourceListItems}
        disabled
        contextMenuItems={[{ id: 'open', type: 'normal', label: 'Open' }]}
        onContextMenuAction={({ menuItemId }) => {
          reported.contextMenuActions.push(menuItemId)
        }}
        layout={{ height: 80 }}
      />
    </View>
  )
}

type NavigatorParams = { Home: undefined }
const Stack = createStackNavigator<NavigatorParams>()
let setToolbarMounted: ((mounted: boolean) => void) | undefined

function NavigatorHome() {
  const [toolbarMounted, setMounted] = useState(false)
  useEffect(() => {
    setToolbarMounted = setMounted
    return () => {
      setToolbarMounted = undefined
    }
  }, [])
  return (
    <View layout={{ flex: 1, padding: 16 }}>
      {toolbarMounted ? (
        <WindowToolbar items={[{ id: 'compose', kind: 'button', label: 'Compose', symbolName: 'square.and.pencil' }]} />
      ) : null}
      <Text fontSize={14}>Navigator Toolbar Home</Text>
    </View>
  )
}

/** A one-screen stack, whose title toolbar a WindowToolbar replaces while it is mounted. */
function NavigatorToolbarFixture() {
  return (
    <View layout={{ flex: 1 }}>
      <NavigationContainer>
        <Stack.Navigator initialRouteName="Home">
          <Stack.Screen name="Home" component={NavigatorHome} options={{ title: 'Navigator Home' }} />
        </Stack.Navigator>
      </NavigationContainer>
    </View>
  )
}

interface ControlFixBridge {
  openControlFixesWindow: () => string
  closeControlFixesWindow: () => string
  getControlFixReports: () => string
  openNavigatorToolbarWindow: () => string
  setNavigatorWindowToolbarMounted: (mounted: boolean) => string
  closeNavigatorToolbarWindow: () => string
}

declare global {
  var __nitroControlFixBridge: ControlFixBridge | undefined
}

export function installControlFixBridge(): void {
  let controlsWindow: DesktopWindow | undefined
  let navigatorWindow: DesktopWindow | undefined

  globalThis.__nitroControlFixBridge = {
    openControlFixesWindow: () => {
      reported.comboSubmits = []
      reported.selectedIndices = []
      reported.contextMenuActions = []
      reported.secondaryClicks = []
      reported.focusChanges = []
      controlsWindow = createDesktopWindow({ title: 'Control Fixes', width: 420, height: 320 }, () => (
        <ControlFixesFixture />
      ))
      return 'ok'
    },

    closeControlFixesWindow: () => {
      controlsWindow?.destroy()
      controlsWindow = undefined
      return 'ok'
    },

    getControlFixReports: () => JSON.stringify(reported),

    openNavigatorToolbarWindow: () => {
      navigatorWindow = createDesktopWindow({ title: 'Navigator Toolbar', width: 420, height: 220 }, () => (
        <NavigatorToolbarFixture />
      ))
      return 'ok'
    },

    setNavigatorWindowToolbarMounted: (mounted) => {
      setToolbarMounted?.(mounted)
      return String(setToolbarMounted !== undefined)
    },

    closeNavigatorToolbarWindow: () => {
      navigatorWindow?.destroy()
      navigatorWindow = undefined
      return 'ok'
    },
  }
}
