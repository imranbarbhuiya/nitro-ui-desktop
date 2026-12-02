import { useEffect, useMemo, useState } from 'react'
import { TapGestureRecognizer, Text, useRootContext, View } from 'nitro-ui-renderer'
import landscape from './assets/landscape.png'
import { getHostController, getHostWindow } from './checks/hostContext'
import { runProgrammaticChecks, type CheckOutcome } from './checks/partAChecks'
import { CounterScreen } from './screens/CounterScreen'
import { GesturesKeysScreen } from './screens/GesturesKeysScreen'
import { ImageFontsScreen } from './screens/ImageFontsScreen'
import { ScrollScreen } from './screens/ScrollScreen'
import { TextInputScreen } from './screens/TextInputScreen'
import { TransformsTextScreen } from './screens/TransformsTextScreen'
import { VisualsAnimScreen } from './screens/VisualsAnimScreen'

type ScreenId = 'counter' | 'transforms' | 'scroll' | 'inputs' | 'images' | 'visuals' | 'gestures'

const tabs: readonly { id: ScreenId; label: string; key: string }[] = [
  { id: 'counter', label: 'Tab:Counter', key: '1' },
  { id: 'transforms', label: 'Tab:Transforms', key: '2' },
  { id: 'scroll', label: 'Tab:Scroll', key: '3' },
  { id: 'inputs', label: 'Tab:Inputs', key: '4' },
  { id: 'images', label: 'Tab:Images', key: '5' },
  { id: 'visuals', label: 'Tab:Visuals', key: '6' },
  { id: 'gestures', label: 'Tab:Gestures', key: '7' },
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
        background: active ? '#2563eb' : '#e2e8f0',
        cornerRadius: 8,
      }}
      layout={{ paddingVertical: 6, paddingHorizontal: 10 }}
      gestureRecognizers={tap}
    >
      <Text fontSize={12} fontWeight="semibold" color={active ? '#ffffff' : '#1e293b'}>
        {label}
      </Text>
    </View>
  )
}

export function App() {
  const controller = useRootContext()
  const [activeTab, setActiveTab] = useState<ScreenId>('counter')
  const [checksReport, setChecksReport] = useState<string>('')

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
      style={{ background: '#f3f5f9' }}
      layout={{
        flex: 1,
        flexDirection: 'column',
      }}
    >
      <View
        style={{ background: '#ffffff', borderColor: '#d7deea' }}
        layout={{
          flexDirection: 'row',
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
        {activeTab === 'counter' ? <CounterScreen /> : null}
        {activeTab === 'transforms' ? <TransformsTextScreen /> : null}
        {activeTab === 'scroll' ? <ScrollScreen /> : null}
        {activeTab === 'inputs' ? <TextInputScreen /> : null}
        {activeTab === 'images' ? <ImageFontsScreen /> : null}
        {activeTab === 'visuals' ? <VisualsAnimScreen /> : null}
        {activeTab === 'gestures' ? <GesturesKeysScreen /> : null}
      </View>

      {checksReport !== '' ? (
        <View layout={{ height: 0, overflow: 'hidden' }}>
          <Text fontSize={1}>{`NITRO_CHECKS:${checksReport}`}</Text>
        </View>
      ) : null}
    </View>
  )
}
