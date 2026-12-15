import { useMemo, useState } from 'react'
import { renderRoot, TapGestureRecognizer, Text, TextInput, useRootContext, View, ViewController } from 'nitro-ui-renderer'
import { useExampleTheme } from './theme'

/** scripts/devLoopTest.ts edits this line to check that Fast Refresh applies an edit and keeps the taps below. */
const PROBE_LABEL = 'Dev loop probe v1'

function useTap(onTap: () => void) {
  return useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = onTap
    return [gesture]
  }, [onTap])
}

/**
 * A sheet of the app's own, with a text field: the dev menu and the error sheet open over it in the dev loop test, and
 * two errors logged in one turn must still take the focus from it.
 */
function ProbeSheet({ controller }: { controller: ViewController }) {
  const theme = useExampleTheme()
  const close = useMemo(() => () => controller.dismiss(true, () => {}), [controller])
  const closeTap = useTap(close)
  const logTwo = useMemo(
    () => () => {
      console.error(new Error('Dev loop probe error one'))
      console.error(new Error('Dev loop probe error two'))
    },
    [],
  )
  const logTwoTap = useTap(logTwo)
  return (
    <View style={{ background: theme.card }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 12, alignItems: 'flex-start' }}>
      <Text fontSize={18} fontWeight="semibold" color={theme.textStrong}>
        Probe sheet
      </Text>
      <TextInput placeholder="Probe sheet field" layout={{ width: 240 }} />
      <View style={{ background: theme.chip, cornerRadius: 10 }} layout={{ paddingVertical: 8, paddingHorizontal: 16 }} gestureRecognizers={closeTap}>
        <Text fontSize={14} color={theme.textStrong}>
          Close probe sheet
        </Text>
      </View>
      <View style={{ background: theme.chip, cornerRadius: 10 }} layout={{ paddingVertical: 8, paddingHorizontal: 16 }} gestureRecognizers={logTwoTap}>
        <Text fontSize={14} color={theme.textStrong}>
          Log two probe errors
        </Text>
      </View>
    </View>
  )
}

/**
 * The Dev screen: a label the dev loop test edits while the app runs from `nitro-ui-windows start`, a tap count whose
 * state Fast Refresh must keep, a button that logs an error for the error sheet to symbolicate back to this file, and
 * one that opens a sheet of the app's for the dev tools to open over.
 */
export function DevLoopProbe() {
  const theme = useExampleTheme()
  const root = useRootContext()
  const [taps, setTaps] = useState(0)
  const tap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      setTaps((current) => current + 1)
    }
    return [gesture]
  }, [])
  const logError = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      console.error(new Error('Dev loop probe error'))
    }
    return [gesture]
  }, [])
  const openSheet = useMemo(
    () => () => {
      const sheet = new ViewController()
      renderRoot(<ProbeSheet controller={sheet} />, sheet)
      root.present(sheet, true, () => {})
    },
    [root],
  )
  const openSheetTap = useTap(openSheet)
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', justifyContent: 'center', alignItems: 'center', padding: 24, gap: 14 }}>
      <Text fontSize={20} fontWeight="semibold" color={theme.textStrong}>
        {PROBE_LABEL}
      </Text>
      <View style={{ background: '#2563eb', cornerRadius: 10 }} layout={{ paddingVertical: 10, paddingHorizontal: 20 }} gestureRecognizers={tap}>
        <Text fontSize={14} fontWeight="semibold" color="#ffffff">
          {`Probe taps: ${taps}`}
        </Text>
      </View>
      <View style={{ background: theme.chip, cornerRadius: 10, borderColor: theme.border }} layout={{ paddingVertical: 10, paddingHorizontal: 20, borderWidth: 1 }} gestureRecognizers={logError}>
        <Text fontSize={14} fontWeight="semibold" color={theme.textStrong}>
          Log a probe error
        </Text>
      </View>
      <View style={{ background: theme.chip, cornerRadius: 10, borderColor: theme.border }} layout={{ paddingVertical: 10, paddingHorizontal: 20, borderWidth: 1 }} gestureRecognizers={openSheetTap}>
        <Text fontSize={14} fontWeight="semibold" color={theme.textStrong}>
          Open probe sheet
        </Text>
      </View>
      <Text fontSize={13} color={theme.textMuted} layout={{ width: 420 }}>
        Run the app from `nitro-ui-windows start` and edit src/DevLoopProbe.tsx: the label changes in place and the taps stay.
      </Text>
    </View>
  )
}
