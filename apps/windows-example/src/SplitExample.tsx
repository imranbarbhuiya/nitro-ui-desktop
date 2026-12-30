import { useEffect, useMemo, useState } from 'react'
import { createSplitNavigator, useNavigation, useRoute, useSplitView, type SplitBehavior, type SplitDisplayMode, type SplitNavigationProp } from 'nitro-ui-navigation'
import { ScrollView, ScrollViewContent, TapGestureRecognizer, Text, TextInput, View } from 'nitro-ui-renderer'
import { probeActions, probeState } from './probeState'
import { useExampleTheme } from './theme'

type SplitParams = {
  Library: undefined
  Item: { n: number }
}

const Split = createSplitNavigator<SplitParams>()

const displayModes: SplitDisplayMode[] = ['automatic', 'detailOnly', 'sidebarBesideDetail', 'sidebarOverDetail']
const splitBehaviors: SplitBehavior[] = ['automatic', 'tile', 'overlay', 'displace']

/**
 * A split navigator in the Split tab: a library in the sidebar, items opened beside it (each with an inspector), and a
 * placeholder while none is open. The self-test drives it through its buttons and the probe actions below, and resizes
 * the window to collapse and expand it.
 */
export function SplitExample() {
  const [collapsed, setCollapsed] = useState(false)
  const [displayMode, setDisplayMode] = useState<SplitDisplayMode>('automatic')
  const [splitBehavior, setSplitBehavior] = useState<SplitBehavior>('automatic')
  const [minimumDetailWidth, setMinimumDetailWidth] = useState<number | undefined>(undefined)
  // Bumped to mount the navigator again (the self-test's first mount with a display mode set).
  const [mount, setMount] = useState(0)
  useEffect(() => {
    probeActions.splitPrefersCollapsed = (on = 1) => setCollapsed(on !== 0)
    probeActions.splitDisplayMode = (index = 0) => setDisplayMode(displayModes[index] ?? 'automatic')
    probeActions.splitBehavior = (index = 0) => setSplitBehavior(splitBehaviors[index] ?? 'automatic')
    probeActions.splitMinimumDetailWidth = (width = 0) => setMinimumDetailWidth(width === 0 ? undefined : width)
    probeActions.splitRemount = () => setMount((count) => count + 1)
    return () => {
      delete probeActions.splitPrefersCollapsed
      delete probeActions.splitDisplayMode
      delete probeActions.splitBehavior
      delete probeActions.splitMinimumDetailWidth
      delete probeActions.splitRemount
    }
  }, [])
  return (
    <Split.Navigator
      key={mount}
      collapsed={collapsed}
      displayMode={displayMode}
      splitBehavior={splitBehavior}
      minimumDetailWidth={minimumDetailWidth}
      onDisplayModeChange={(mode) => {
        probeState.split.displayModeEvents += `${mode},`
      }}
      placeholder={<Placeholder />}
    >
      <Split.Screen name="Library" component={Library} options={{ title: 'Library' }} />
      <Split.Screen
        name="Item"
        component={Item}
        // Items from 900 on hide their header (the self-test's back without a Back button).
        options={({ route }) => ({
          title: `Item ${route.params.n}`,
          headerShown: route.params.n < 900,
          inspector: <ItemInspector n={route.params.n} />,
          inspectorTitle: 'Item details',
        })}
      />
    </Split.Navigator>
  )
}

type Navigation = SplitNavigationProp<SplitParams>

function Button({ label, onTap }: { label: string; onTap: () => void }) {
  const theme = useExampleTheme()
  const gestures = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = onTap
    return [gesture]
    // The buttons' handlers use only values that stay the same while a screen is mounted.
  }, [])
  return (
    <View style={{ background: theme.chip, cornerRadius: 10, borderColor: theme.border }} layout={{ paddingVertical: 8, paddingHorizontal: 16, borderWidth: 1 }} gestureRecognizers={gestures}>
      <Text fontSize={14} fontWeight="semibold" color={theme.textStrong}>
        {label}
      </Text>
    </View>
  )
}

/** Records what the split tells its screens, for the self-test. */
function useRecordSplit() {
  const split = useSplitView()
  useEffect(() => {
    probeState.split.collapsed = split.isCollapsed
    probeState.split.displayMode = split.displayMode
    probeState.split.inspector = split.isInspectorVisible
  }, [split])
  return split
}

let nextItem = 1

const shelves = Array.from({ length: 40 }, (_, index) => index + 1)

function Library() {
  const theme = useExampleTheme()
  const navigation = useNavigation<Navigation>()
  const split = useRecordSplit()
  useEffect(() => {
    const record = () => {
      const state = navigation.getState()
      probeState.split.routes = state.routes.map((route) => (route.name === 'Item' ? `Item ${(route.params as { n: number }).n}` : route.name)).join(',')
    }
    record()
    return navigation.addListener('state', record)
  }, [navigation])
  useEffect(() => {
    probeActions.splitShowDetail = (n = 1) => navigation.showDetail('Item', { n: n })
    probeActions.splitPush = () => navigation.push('Item', { n: 100 + nextItem++ })
    probeActions.splitPushHeaderless = () => navigation.push('Item', { n: 900 + nextItem++ })
    probeActions.splitPopToTop = () => navigation.dispatch({ type: 'POP_TO_TOP' })
    probeActions.splitPop = () => navigation.goBack()
    probeActions.splitShowSidebar = () => split.showSidebar()
    probeActions.splitHideSidebar = () => split.hideSidebar()
    probeActions.splitHideInspector = () => split.hideInspector()
    return () => {
      for (const name of ['splitShowDetail', 'splitPush', 'splitPushHeaderless', 'splitPopToTop', 'splitPop', 'splitShowSidebar', 'splitHideSidebar', 'splitHideInspector']) {
        delete probeActions[name]
      }
    }
  }, [navigation, split])
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', padding: 16, gap: 10, alignItems: 'flex-start' }}>
      <Button label="Show item 1" onTap={() => navigation.showDetail('Item', { n: 1 })} />
      <Button label="Show item 2" onTap={() => navigation.showDetail('Item', { n: 2 })} />
      {/* The self-test scrolls the shelves and focuses the filter, then collapses and expands the split: both stay. */}
      <TextInput placeholder="Library filter" layout={{ width: 180 }} />
      <ScrollView layout={{ flex: 1, alignSelf: 'stretch' }}>
        <ScrollViewContent layout={{ flexDirection: 'column', gap: 6 }}>
          {shelves.map((n) => (
            <Text key={n} fontSize={14} color={theme.textStrong}>{`Shelf ${n}`}</Text>
          ))}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}

function Placeholder() {
  const theme = useExampleTheme()
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
      <Text fontSize={16} color={theme.textMuted}>
        Pick an item
      </Text>
    </View>
  )
}

function Item() {
  const theme = useExampleTheme()
  const navigation = useNavigation<Navigation>()
  const route = useRoute()
  const n = (route.params as { n: number }).n
  const split = useRecordSplit()
  useEffect(() => {
    // The focused item's inspector (registered by each item; the last one mounted is the one on top).
    probeActions.splitShowInspector = () => split.showInspector()
  }, [split])
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 12, alignItems: 'flex-start' }}>
      <Text fontSize={16} color={theme.textStrong}>{`Item content ${n}`}</Text>
      <Button label="Open related item" onTap={() => navigation.push('Item', { n: 100 + nextItem++ })} />
      <Button label="Show inspector" onTap={() => split.showInspector()} />
      {/* Clicked while the split is collapsed in the self-test, which checks focus stays here when it expands. */}
      <TextInput placeholder="Item note" layout={{ width: 180 }} />
    </View>
  )
}

function ItemInspector({ n }: { n: number }) {
  const theme = useExampleTheme()
  return (
    <View style={{ background: theme.card }} layout={{ flex: 1, padding: 16 }}>
      <Text fontSize={14} color={theme.textStrong}>{`Inspector for item ${n}`}</Text>
    </View>
  )
}
