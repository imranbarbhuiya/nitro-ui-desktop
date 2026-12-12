import { useMemo, useState } from 'react'
import { TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'
import { useExampleTheme } from './theme'

/** scripts/devLoopTest.ts edits this line to check that Fast Refresh applies an edit and keeps the taps below. */
const PROBE_LABEL = 'Dev loop probe v1'

/**
 * The Dev screen: a label the dev loop test edits while the app runs from `nitro-ui-windows start`, a tap count whose
 * state Fast Refresh must keep, and a button that logs an error for the error sheet to symbolicate back to this file.
 */
export function DevLoopProbe() {
  const theme = useExampleTheme()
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
      <Text fontSize={13} color={theme.textMuted} layout={{ width: 420 }}>
        Run the app from `nitro-ui-windows start` and edit src/DevLoopProbe.tsx: the label changes in place and the taps stay.
      </Text>
    </View>
  )
}
