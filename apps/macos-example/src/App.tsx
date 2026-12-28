import { useEffect, useMemo, useState } from 'react'
import { TapGestureRecognizer, Text, useRootContext, View } from 'nitro-ui-renderer'
import landscape from './assets/landscape.png'
import { getHostController, getHostWindow } from './checks/hostContext'
import { runProgrammaticChecks, type CheckOutcome } from './checks/partAChecks'
import { CounterScreen } from './screens/CounterScreen'
import { DesktopMenusTrayScreen } from './screens/DesktopMenusTrayScreen'
import { DesktopPointerDndScreen } from './screens/DesktopPointerDndScreen'
import { DesktopSystemScreen } from './screens/DesktopSystemScreen'
import { DesktopWindowsScreen } from './screens/DesktopWindowsScreen'
import { FocusScreen } from './screens/FocusScreen'
import { GesturesKeysScreen } from './screens/GesturesKeysScreen'
import { GlassScreen } from './screens/GlassScreen'
import { ImageFontsScreen } from './screens/ImageFontsScreen'
import { ListBenchScreen, ListScreen } from './screens/ListScreen'
import { NativeControlsScreen } from './screens/NativeControlsScreen'
import { NavigationSplitScreen } from './screens/NavigationSplitScreen'
import { ParityScreen } from './screens/ParityScreen'
import { ScrollScreen } from './screens/ScrollScreen'
import { TextInputScreen } from './screens/TextInputScreen'
import { TransformsTextScreen } from './screens/TransformsTextScreen'
import { VisualsAnimScreen } from './screens/VisualsAnimScreen'
import { installDesktopTestBridge } from './checks/desktopChecks'
import { NavigationFixesFixture } from './checks/navigationFixesFixture'
import { StackSheetFixture, type StackSheetFixtureMode } from './checks/stackSheetFixture'
import { installParityTestBridge } from './checks/parityChecks'
import { GestureRelationsFixture } from './checks/gestureRelationsFixture'
import { ViewFixesFixture } from './checks/viewFixesFixture'
import { useExampleTheme } from './theme'

type ScreenId =
  | 'counter'
  | 'transforms'
  | 'scroll'
  | 'inputs'
  | 'images'
  | 'visuals'
  | 'gestures'
  | 'd-windows'
  | 'd-menus'
  | 'd-system'
  | 'd-pointer'
  | 'list'
  | 'glass'
  | 'controls'
  | 'split'
  | 'parity'
  | 'focus'

const tabs: readonly { id: ScreenId; label: string; key: string }[] = [
  { id: 'counter', label: 'Tab:Counter', key: '1' },
  { id: 'transforms', label: 'Tab:Transforms', key: '2' },
  { id: 'scroll', label: 'Tab:Scroll', key: '3' },
  { id: 'inputs', label: 'Tab:Inputs', key: '4' },
  { id: 'images', label: 'Tab:Images', key: '5' },
  { id: 'visuals', label: 'Tab:Visuals', key: '6' },
  { id: 'gestures', label: 'Tab:Gestures', key: '7' },
  { id: 'd-windows', label: 'Tab:Windows', key: '8' },
  { id: 'd-menus', label: 'Tab:Menus', key: '9' },
  { id: 'd-system', label: 'Tab:System', key: '0' },
  { id: 'd-pointer', label: 'Tab:Pointer', key: '-' },
  { id: 'list', label: 'Tab:List', key: '=' },
  { id: 'glass', label: 'Tab:Glass', key: 'g' },
  { id: 'controls', label: 'Tab:Controls', key: 'u' },
  { id: 'split', label: 'Tab:Split', key: 'y' },
  { id: 'parity', label: 'Tab:Parity', key: 'p' },
  { id: 'focus', label: 'Tab:Focus', key: 'f' },
]

function TabButton({
  label,
  active,
  onSelect,
}: {
  label: string
  active: boolean
  onSelect: () => void
}) {
  const theme = useExampleTheme()
  const tap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      onSelect()
    }
    return [gesture]
  }, [onSelect])

  return (
    <View
      style={{
        background: active ? '#2563eb' : theme.chip,
        cornerRadius: 8,
      }}
      layout={{ paddingVertical: 6, paddingHorizontal: 10 }}
      gestureRecognizers={tap}
    >
      <Text fontSize={12} fontWeight="semibold" color={active ? '#ffffff' : theme.text}>
        {label}
      </Text>
    </View>
  )
}

type ShadowBenchVariant = 'outset' | 'inset' | 'translucent'

declare global {
  var __nitroMountShadowBench: ((count: number, variant?: ShadowBenchVariant) => void) | undefined
  var __nitroMountViewFixes: ((mounted: boolean) => void) | undefined
}

const shadowBenchStyles = {
  outset: {
    background: '#ffffff',
    boxShadow: [{ offsetX: 0, offsetY: 6, blurRadius: 14, spreadDistance: 0, color: '#1e3a8a44' }],
  },
  inset: {
    background: '#f1f5f9',
    boxShadow: [{ offsetX: 0, offsetY: 3, blurRadius: 8, spreadDistance: 0, color: '#0f172a55', inset: true }],
  },
  translucent: {
    background: '#ffffff99',
    boxShadow: [{ offsetX: 0, offsetY: 6, blurRadius: 12, spreadDistance: 2, color: '#0f172a44' }],
  },
} as const

function ShadowBenchGrid({ count, variant }: { count: number; variant: ShadowBenchVariant }) {
  const rows = 10
  const cols = Math.max(1, Math.ceil(count / rows))
  const rowIndices = Array.from({ length: rows }, (_, r) => r)
  const colIndices = Array.from({ length: cols }, (_, c) => c)
  return (
    <View layout={{ flex: 1, padding: 8, gap: 6 }}>
      {rowIndices.map((r) => (
        <View key={r} layout={{ flex: 1, flexDirection: 'row', gap: 6 }}>
          {colIndices.map((c) => (
            <View
              key={c}
              style={{ ...shadowBenchStyles[variant], cornerRadius: 8 }}
              layout={{ flex: 1 }}
            />
          ))}
        </View>
      ))}
    </View>
  )
}

export function App() {
  const theme = useExampleTheme()
  const controller = useRootContext()
  const [activeTab, setActiveTab] = useState<ScreenId>('counter')
  const [checksReport, setChecksReport] = useState<string>('')
  const [shadowBench, setShadowBench] = useState<{ count: number; variant: ShadowBenchVariant }>({
    count: 0,
    variant: 'outset',
  })
  const [listBenchCount, setListBenchCount] = useState<number>(0)
  const [navigationFixesMounted, setNavigationFixesMounted] = useState(false)
  const [stackSheetFixtureMode, setStackSheetFixtureMode] = useState<StackSheetFixtureMode>('off')
  const [viewFixesMounted, setViewFixesMounted] = useState(false)
  const [gestureRelationsMounted, setGestureRelationsMounted] = useState(false)

  useEffect(() => {
    installDesktopTestBridge(landscape)
    installParityTestBridge()
    globalThis.__nitroMountShadowBench = (count: number, variant: ShadowBenchVariant = 'outset') => {
      setShadowBench({ count, variant })
    }
    globalThis.__nitroMountListBench = (count: number) => {
      setListBenchCount(count)
    }
    globalThis.__nitroMountNavigationFixes = setNavigationFixesMounted
    globalThis.__nitroMountStackSheetFixture = setStackSheetFixtureMode
    globalThis.__nitroMountViewFixes = setViewFixesMounted
    globalThis.__nitroMountGestureRelations = setGestureRelationsMounted
    return () => {
      globalThis.__nitroMountShadowBench = undefined
      globalThis.__nitroMountListBench = undefined
      globalThis.__nitroMountNavigationFixes = undefined
      globalThis.__nitroMountStackSheetFixture = undefined
      globalThis.__nitroMountViewFixes = undefined
      globalThis.__nitroMountGestureRelations = undefined
      globalThis.__nitroDesktopBridge = undefined
      globalThis.__nitroParityBridge = undefined
    }
  }, [])

  useEffect(() => {
    let mounted = true
    const windowRef = getHostWindow()
    const hostController = getHostController()
    if (windowRef !== undefined && hostController !== undefined) {
      void runProgrammaticChecks(windowRef, hostController.view, landscape).then(
        (outcomes: CheckOutcome[]) => {
          if (mounted) {
            setChecksReport(JSON.stringify(outcomes))
          }
        },
        (error: unknown) => {
          if (mounted) {
            const failure: CheckOutcome[] = [
              { name: 'programmaticChecks.exception', passed: false, detail: String(error) },
            ]
            setChecksReport(JSON.stringify(failure))
          }
        },
      )
    }
    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    const subscriptions = tabs.map((tab) =>
      controller.addOnKeyPressedListener(tab.key, ['command'], () => {
        setActiveTab(tab.id)
      }),
    )
    return () => {
      for (const subscription of subscriptions) {
        subscription.remove()
      }
    }
  }, [controller])

  return (
    <View
      style={{ background: theme.canvas }}
      layout={{
        flex: 1,
        flexDirection: 'column',
      }}
    >
      <View
        style={{ background: theme.surface, borderColor: theme.border }}
        layout={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          paddingVertical: 10,
          paddingHorizontal: 14,
          gap: 8,
          borderWidth: 1,
        }}
      >
        {tabs.map((tab) => (
          <TabButton
            key={tab.id}
            label={tab.label}
            active={activeTab === tab.id}
            onSelect={() => {
              setActiveTab(tab.id)
            }}
          />
        ))}
      </View>

      <View layout={{ flex: 1 }}>
        {shadowBench.count > 0 ? (
          <ShadowBenchGrid count={shadowBench.count} variant={shadowBench.variant} />
        ) : listBenchCount > 0 ? (
          <ListBenchScreen count={listBenchCount} />
        ) : navigationFixesMounted ? (
          <NavigationFixesFixture />
        ) : stackSheetFixtureMode !== 'off' ? (
          <StackSheetFixture key={stackSheetFixtureMode} mode={stackSheetFixtureMode} />
        ) : viewFixesMounted ? (
          <ViewFixesFixture />
        ) : gestureRelationsMounted ? (
          <GestureRelationsFixture />
        ) : (
          <>
            {activeTab === 'counter' ? <CounterScreen /> : null}
            {activeTab === 'transforms' ? <TransformsTextScreen /> : null}
            {activeTab === 'scroll' ? <ScrollScreen /> : null}
            {activeTab === 'inputs' ? <TextInputScreen /> : null}
            {activeTab === 'images' ? <ImageFontsScreen /> : null}
            {activeTab === 'visuals' ? <VisualsAnimScreen /> : null}
            {activeTab === 'gestures' ? <GesturesKeysScreen /> : null}
            {activeTab === 'd-windows' ? <DesktopWindowsScreen /> : null}
            {activeTab === 'd-menus' ? <DesktopMenusTrayScreen /> : null}
            {activeTab === 'd-system' ? <DesktopSystemScreen /> : null}
            {activeTab === 'd-pointer' ? <DesktopPointerDndScreen /> : null}
            {activeTab === 'list' ? <ListScreen /> : null}
            {activeTab === 'glass' ? <GlassScreen /> : null}
            {activeTab === 'controls' ? <NativeControlsScreen /> : null}
            {activeTab === 'split' ? <NavigationSplitScreen /> : null}
            {activeTab === 'parity' ? <ParityScreen /> : null}
            {activeTab === 'focus' ? <FocusScreen /> : null}
          </>
        )}
      </View>

      {checksReport !== '' ? (
        <View layout={{ height: 0, overflow: 'hidden' }}>
          <Text fontSize={1}>{`NITRO_CHECKS:${checksReport}`}</Text>
        </View>
      ) : null}
    </View>
  )
}
