import { useEffect, useRef, useState } from 'react'
import { Button, SourceList, type SourceListItem } from 'nitro-ui-desktop'
import {
  createSplitNavigator,
  NavigationContainer,
  useSplitView,
  type SplitDisplayMode,
  type SplitNavigationProp,
} from 'nitro-ui-navigation'
import { Text, View } from 'nitro-ui-renderer'
import { useExampleTheme } from '../theme'

type SplitParamList = {
  Sidebar: undefined
  Detail: { itemId: string }
  SubDetail: { label: string }
}

const Split = createSplitNavigator<SplitParamList>()

export interface SplitTestSnapshot {
  displayModeEvents: string[]
  blockedPopCount: number
}

declare global {
  var __nitroSplitBridge:
    | {
        setMounted: (mounted: boolean) => void
        showSidebar: () => void
        hideSidebar: () => void
        showInspector: () => void
        hideInspector: () => void
        pushSubDetail: (label: string) => void
        setBlockPop: (block: boolean) => void
        setPrefersCollapsed: (collapsed: boolean) => void
        getSnapshot: () => SplitTestSnapshot
      }
    | undefined
}

interface SplitActions {
  showSidebar: () => void
  hideSidebar: () => void
  showInspector: () => void
  hideInspector: () => void
  pushSubDetail: (label: string) => void
}

/** What the bridge calls while the split view is not mounted. */
const noActions: SplitActions = {
  showSidebar: () => {},
  hideSidebar: () => {},
  showInspector: () => {},
  hideInspector: () => {},
  pushSubDetail: () => {},
}

const sidebarItems: SourceListItem[] = [
  { id: 'sec-nav', label: 'Sections', isSection: true },
  { id: 'overview', parentId: 'sec-nav', label: 'Overview', symbolName: 'house' },
  { id: 'activity', parentId: 'sec-nav', label: 'Activity', symbolName: 'bolt' },
]

function SidebarPane({
  navigation,
  activeDetailId,
  onSelectDetail,
  onBindActions,
}: {
  navigation: SplitNavigationProp<SplitParamList, 'Sidebar'>
  activeDetailId: string
  onSelectDetail: (id: string) => void
  onBindActions: (actions: SplitActions) => void
}) {
  const splitView = useSplitView()

  useEffect(() => {
    onBindActions({
      showSidebar: splitView.showSidebar,
      hideSidebar: splitView.hideSidebar,
      showInspector: splitView.showInspector,
      hideInspector: splitView.hideInspector,
      pushSubDetail: (label: string) => {
        navigation.push('SubDetail', { label: label })
      },
    })
  }, [navigation, onBindActions, splitView])

  return (
    <View layout={{ flex: 1, paddingTop: 8 }}>
      <SourceList
        items={sidebarItems}
        selectedId={activeDetailId}
        onSelect={(id) => {
          onSelectDetail(id)
          navigation.showDetail('Detail', { itemId: id })
        }}
        layout={{ flex: 1 }}
      />
    </View>
  )
}

function DetailPane({
  itemId,
  onPushSub,
}: {
  itemId: string
  onPushSub: () => void
}) {
  const theme = useExampleTheme()
  const splitView = useSplitView()
  return (
    <View layout={{ flex: 1, padding: 16, gap: 10 }}>
      <Text fontSize={18} fontWeight="bold" color={theme.textStrong}>{`Detail: ${itemId}`}</Text>
      <Text fontSize={13} color={theme.textSecondary}>{`collapsed=${splitView.isCollapsed} mode=${splitView.displayMode} inspector=${splitView.isInspectorVisible}`}</Text>
      <View layout={{ flexDirection: 'row', gap: 8 }}>
        <Button title="Push SubDetail" onPress={onPushSub} />
        <Button
          title={splitView.isInspectorVisible ? 'Hide Inspector' : 'Show Inspector'}
          onPress={() => {
            if (splitView.isInspectorVisible) {
              splitView.hideInspector()
            } else {
              splitView.showInspector()
            }
          }}
        />
      </View>
    </View>
  )
}

function SubDetailPane({
  label,
  navigation,
  blockPopRef,
  onBlockedPop,
}: {
  label: string
  navigation: SplitNavigationProp<SplitParamList, 'SubDetail'>
  blockPopRef: { current: boolean }
  onBlockedPop: () => void
}) {
  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', (event) => {
      if (blockPopRef.current) {
        event.preventDefault()
        onBlockedPop()
      }
    })
    return unsubscribe
  }, [navigation, blockPopRef, onBlockedPop])

  const theme = useExampleTheme()
  return (
    <View layout={{ flex: 1, padding: 16, gap: 8 }}>
      <Text fontSize={18} fontWeight="bold" color={theme.textStrong}>{`SubDetail: ${label}`}</Text>
      <Button
        title="Back"
        onPress={() => {
          navigation.goBack()
        }}
      />
    </View>
  )
}

function InspectorPane({ itemId }: { itemId: string }) {
  const theme = useExampleTheme()
  return (
    <View layout={{ flex: 1, padding: 14, gap: 6 }}>
      <Text fontSize={14} fontWeight="semibold" color={theme.textStrong}>
        Inspector Panel
      </Text>
      <Text fontSize={12} color={theme.textSecondary}>{`Inspecting ${itemId}`}</Text>
    </View>
  )
}

export function NavigationSplitScreen() {
  const theme = useExampleTheme()
  const [mounted, setMounted] = useState(true)
  const [prefersCollapsed, setPrefersCollapsed] = useState(false)
  const [activeDetailId, setActiveDetailId] = useState('overview')
  const [displayModeEvents, setDisplayModeEvents] = useState<string[]>([])
  const [blockedPopCount, setBlockedPopCount] = useState(0)
  const blockPopRef = useRef(false)

  const actionsRef = useRef(noActions)

  const snapshot: SplitTestSnapshot = {
    displayModeEvents: displayModeEvents,
    blockedPopCount: blockedPopCount,
  }
  const snapshotRef = useRef(snapshot)
  snapshotRef.current = snapshot

  useEffect(() => {
    globalThis.__nitroSplitBridge = {
      setMounted: (next) => {
        if (!next) {
          actionsRef.current = noActions
        }
        setMounted(next)
      },
      showSidebar: () => { actionsRef.current.showSidebar() },
      hideSidebar: () => { actionsRef.current.hideSidebar() },
      showInspector: () => { actionsRef.current.showInspector() },
      hideInspector: () => { actionsRef.current.hideInspector() },
      pushSubDetail: (label) => { actionsRef.current.pushSubDetail(label) },
      setBlockPop: (block) => {
        blockPopRef.current = block
      },
      setPrefersCollapsed: setPrefersCollapsed,
      getSnapshot: () => snapshotRef.current,
    }
    return () => {
      globalThis.__nitroSplitBridge = undefined
    }
  }, [])

  if (!mounted) {
    return (
      <View layout={{ flex: 1, padding: 16 }}>
        <Text fontSize={14} color={theme.text}>
          SplitUnmounted
        </Text>
      </View>
    )
  }

  return (
    <View layout={{ flex: 1 }}>
      <NavigationContainer>
        <Split.Navigator
          initialRouteName="Detail"
          collapsed={prefersCollapsed}
          showsSidebarToggle={false}
          sidebarWidth={210}
          minimumSidebarWidth={160}
          maximumSidebarWidth={300}
          minimumDetailWidth={320}
          inspectorWidth={220}
          onDisplayModeChange={(mode: Exclude<SplitDisplayMode, 'automatic'>) => {
            setDisplayModeEvents((prev) => [...prev, mode])
          }}
          placeholder={
            <View layout={{ flex: 1, padding: 16 }}>
              <Text fontSize={14} color={theme.textMuted}>
                Select an item
              </Text>
            </View>
          }
        >
          <Split.Screen name="Sidebar" options={{ title: 'Sidebar' }}>
            {({ navigation }) => (
              <SidebarPane
                navigation={navigation}
                activeDetailId={activeDetailId}
                onSelectDetail={setActiveDetailId}
                onBindActions={(actions) => {
                  actionsRef.current = actions
                }}
              />
            )}
          </Split.Screen>
          <Split.Screen
            name="Detail"
            initialParams={{ itemId: 'overview' }}
            options={({ route }) => ({
              title: route.params.itemId,
              inspectorTitle: 'Details Inspector',
              inspector: <InspectorPane itemId={route.params.itemId} />,
            })}
          >
            {({ route, navigation }) => (
              <DetailPane
                itemId={route.params.itemId}
                onPushSub={() => {
                  navigation.push('SubDetail', { label: route.params.itemId })
                }}
              />
            )}
          </Split.Screen>
          <Split.Screen name="SubDetail" options={{ title: 'SubDetail' }}>
            {({ route, navigation }) => (
              <SubDetailPane
                label={route.params.label}
                navigation={navigation}
                blockPopRef={blockPopRef}
                onBlockedPop={() => {
                  setBlockedPopCount((c) => c + 1)
                }}
              />
            )}
          </Split.Screen>
        </Split.Navigator>
      </NavigationContainer>
    </View>
  )
}
