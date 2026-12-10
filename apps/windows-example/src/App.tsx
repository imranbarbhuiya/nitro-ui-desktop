import { useMemo, useState } from 'react'
import { TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'
import { useExampleTheme } from './theme'

/** The Counter screen: a light/dark-aware card, a count label, and a tappable "Increment Counter" button. */
export function App() {
  const theme = useExampleTheme()
  const [count, setCount] = useState(0)

  const incrementTap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      setCount((current) => current + 1)
    }
    return [gesture]
  }, [])

  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 16 }}>
      <View
        style={{ background: theme.card, cornerRadius: 16, borderColor: theme.border }}
        layout={{ flex: 1, flexDirection: 'column', justifyContent: 'center', alignItems: 'center', padding: 24, gap: 14, borderWidth: 1 }}
      >
        <Text fontSize={26} fontWeight="bold" color={theme.textStrong}>
          NitroUI for Windows
        </Text>
        <Text fontSize={14} color={theme.textMuted}>
          {`Theme: ${theme.isDark ? 'dark' : 'light'}`}
        </Text>
        <View style={{ background: theme.countBackground, cornerRadius: 12 }} layout={{ paddingVertical: 12, paddingHorizontal: 24 }}>
          <Text fontSize={22} fontWeight="semibold" color={theme.countText}>
            {`Count: ${count}`}
          </Text>
        </View>
        <View style={{ background: '#2563eb', cornerRadius: 10 }} layout={{ paddingVertical: 10, paddingHorizontal: 20 }} gestureRecognizers={incrementTap}>
          <Text fontSize={14} fontWeight="semibold" color="#ffffff">
            Increment Counter
          </Text>
        </View>
      </View>
      <View
        style={{ background: theme.chip, cornerRadius: 10 }}
        layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 16 }}
      >
        <Text fontSize={13} color={theme.textSecondary}>
          Resize the window: Starlight lays the screen out again
        </Text>
        <Text fontSize={13} fontWeight="medium" color={theme.textStrong}>
          {`Taps: ${count}`}
        </Text>
      </View>
    </View>
  )
}
