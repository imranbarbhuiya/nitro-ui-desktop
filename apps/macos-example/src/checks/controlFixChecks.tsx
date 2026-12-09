import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ComboBox,
  createDesktopWindow,
  SegmentedControl,
  SourceList,
  useDesktopInteraction,
  WindowToolbar,
  type DesktopWindow,
  type SourceListItem,
  type ToolbarItemConfig,
} from 'nitro-ui-desktop'
import { createStackNavigator, NavigationContainer } from 'nitro-ui-navigation'
import { ScrollView, ScrollViewContent, TapGestureRecognizer, Text, View, type ViewRef } from 'nitro-ui-renderer'

/** What the control fixtures reported, read by the native self-test. */
const reported = {
  comboSubmits: [] as string[],
  selectedIndices: [] as number[][],
  contextMenuActions: [] as string[],
  secondaryClicks: [] as string[],
  focusChanges: [] as boolean[],
  /** The names of the fixtures' tap gestures that fired. */
  taps: [] as string[],
  tapCardSecondaryClicks: 0,
  tapCardFocused: false,
}

/** A module constant, so re-renders never send the toolbar new items and only its creation sets them up. */
const toolbarItems: ToolbarItemConfig[] = [
  { id: 'more', kind: 'menu', label: 'More', navigational: true, menuItems: [{ id: 'archive', label: 'Archive' }] },
]

/** A tap gesture that reports `name` when it fires. */
function useTap(name: string) {
  return useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      reported.taps.push(name)
    }
    return [gesture]
  }, [name])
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

/**
 * A focusable card with `onSecondaryClick` and a tap of its own, holding a pressable child. Its secondary-click
 * handler focuses it, as an app does before it shows a context menu.
 */
function TapCard() {
  const ref = useRef<ViewRef | null>(null)
  const cardTap = useTap('card')
  const childTap = useTap('child')
  const attachment = useDesktopInteraction(ref, {
    focusable: true,
    onFocusChange: (focused) => {
      reported.tapCardFocused = focused
    },
    onSecondaryClick: () => {
      reported.tapCardSecondaryClicks += 1
      attachment.current?.focus()
    },
  })
  return (
    <View
      ref={ref}
      gestureRecognizers={cardTap}
      layout={{ height: 52, padding: 12, flexDirection: 'row', alignItems: 'center' }}
      style={{ background: 0xeef2ffff }}
    >
      <View gestureRecognizers={childTap} layout={{ padding: 6 }} style={{ background: 0xc7d2feff }}>
        <Text fontSize={12}>Tap child</Text>
      </View>
    </View>
  )
}

/** A Control-click target, a ComboBox that counts submits, a multi-select SegmentedControl, a disabled SourceList and a toolbar menu. */
function ControlFixesFixture() {
  const [combo, setCombo] = useState('')
  const [indices, setIndices] = useState<number[]>([1])
  return (
    <View layout={{ flex: 1, padding: 12, gap: 8 }}>
      <WindowToolbar items={toolbarItems} />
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
      <TapCard />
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

/**
 * Buttons for what accessibility clients see: a disabled one, one in a disabled container, one in a transparent
 * container, a card holding a nested
 * button, a tap-to-dismiss backdrop holding a scroll view, and tappable text.
 */
function AccessibilityFixture() {
  const disabledTap = useTap('disabled')
  const insideDisabledTap = useTap('insideDisabled')
  const transparentTap = useTap('transparent')
  const cardTap = useTap('a11yCard')
  const deleteTap = useTap('delete')
  const backdropTap = useTap('backdrop')
  const textTap = useTap('text')
  return (
    <View layout={{ flex: 1, padding: 12, gap: 8 }}>
      <View gestureRecognizers={disabledTap} isUserInteractionEnabled={false} layout={{ padding: 6 }}>
        <Text fontSize={12}>Disabled Button</Text>
      </View>
      <View isUserInteractionEnabled={false}>
        <View gestureRecognizers={insideDisabledTap} layout={{ padding: 6 }}>
          <Text fontSize={12}>Inside Disabled</Text>
        </View>
      </View>
      <View style={{ opacity: 0 }}>
        <View gestureRecognizers={transparentTap} layout={{ padding: 6 }}>
          <Text fontSize={12}>Transparent Button</Text>
        </View>
      </View>
      <View gestureRecognizers={cardTap} layout={{ padding: 6, gap: 4 }}>
        <Text fontSize={12}>Card Title</Text>
        <View gestureRecognizers={deleteTap} layout={{ padding: 4 }}>
          <Text fontSize={12}>Delete</Text>
        </View>
      </View>
      <View gestureRecognizers={backdropTap} layout={{ height: 60, padding: 6 }}>
        <ScrollView layout={{ flex: 1 }}>
          <ScrollViewContent layout={{ padding: 4 }}>
            <Text fontSize={12}>Scrolled Text</Text>
          </ScrollViewContent>
        </ScrollView>
      </View>
      <Text gestureRecognizers={textTap} fontSize={12}>
        Tap Text
      </Text>
    </View>
  )
}

type NavigatorParams = { Home: undefined }
const Stack = createStackNavigator<NavigatorParams>()
let setToolbarMounted: ((mounted: boolean) => void) | undefined
let setNavigatorMounted: ((mounted: boolean) => void) | undefined
let setOuterToolbarMounted: ((mounted: boolean) => void) | undefined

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

/**
 * A one-screen stack, whose title toolbar a WindowToolbar replaces while it is mounted, and which can unmount. A
 * second WindowToolbar outside the stack outlives it.
 */
function NavigatorToolbarFixture() {
  const [navigatorMounted, setMounted] = useState(true)
  const [outerToolbarMounted, setOuterMounted] = useState(false)
  useEffect(() => {
    setNavigatorMounted = setMounted
    setOuterToolbarMounted = setOuterMounted
    return () => {
      setNavigatorMounted = undefined
      setOuterToolbarMounted = undefined
    }
  }, [])
  return (
    <View layout={{ flex: 1 }}>
      {outerToolbarMounted ? (
        <WindowToolbar items={[{ id: 'share', kind: 'button', label: 'Share', symbolName: 'square.and.arrow.up' }]} />
      ) : null}
      {navigatorMounted ? (
        <NavigationContainer>
          <Stack.Navigator initialRouteName="Home">
            <Stack.Screen name="Home" component={NavigatorHome} options={{ title: 'Navigator Home' }} />
          </Stack.Navigator>
        </NavigationContainer>
      ) : null}
    </View>
  )
}

interface ControlFixBridge {
  openControlFixesWindow: () => string
  closeControlFixesWindow: () => string
  getControlFixReports: () => string
  openNavigatorToolbarWindow: () => string
  setNavigatorWindowToolbarMounted: (mounted: boolean) => string
  setNavigatorMounted: (mounted: boolean) => string
  setOuterToolbarMounted: (mounted: boolean) => string
  closeNavigatorToolbarWindow: () => string
  openAccessibilityWindow: () => string
  closeAccessibilityWindow: () => string
}

declare global {
  var __nitroControlFixBridge: ControlFixBridge | undefined
}

export function installControlFixBridge(): void {
  let controlsWindow: DesktopWindow | undefined
  let navigatorWindow: DesktopWindow | undefined
  let accessibilityWindow: DesktopWindow | undefined

  globalThis.__nitroControlFixBridge = {
    openControlFixesWindow: () => {
      reported.comboSubmits = []
      reported.selectedIndices = []
      reported.contextMenuActions = []
      reported.secondaryClicks = []
      reported.focusChanges = []
      reported.taps = []
      reported.tapCardSecondaryClicks = 0
      reported.tapCardFocused = false
      controlsWindow = createDesktopWindow({ title: 'Control Fixes', width: 420, height: 400 }, () => (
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

    setNavigatorMounted: (mounted) => {
      setNavigatorMounted?.(mounted)
      return String(setNavigatorMounted !== undefined)
    },

    setOuterToolbarMounted: (mounted) => {
      setOuterToolbarMounted?.(mounted)
      return String(setOuterToolbarMounted !== undefined)
    },

    closeNavigatorToolbarWindow: () => {
      navigatorWindow?.destroy()
      navigatorWindow = undefined
      return 'ok'
    },

    openAccessibilityWindow: () => {
      reported.taps = []
      accessibilityWindow = createDesktopWindow({ title: 'Accessibility Fixtures', width: 360, height: 320 }, () => (
        <AccessibilityFixture />
      ))
      return 'ok'
    },

    closeAccessibilityWindow: () => {
      accessibilityWindow?.destroy()
      accessibilityWindow = undefined
      return 'ok'
    },
  }
}
