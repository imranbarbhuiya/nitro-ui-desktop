import { useMemo, useState } from 'react'
import { Appearance, TapGestureRecognizer, Text, useColorScheme, View } from 'nitro-ui-renderer'

export function TransformsTextScreen() {
  const colorScheme = useColorScheme()
  const [shiftedTaps, setShiftedTaps] = useState(0)
  const [textTaps, setTextTaps] = useState(0)
  const [passthroughTaps, setPassthroughTaps] = useState(0)

  const shiftedTap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      setShiftedTaps((value) => value + 1)
    }
    return [gesture]
  }, [])

  const textTap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      setTextTaps((value) => value + 1)
    }
    return [gesture]
  }, [])

  const passthroughTap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      setPassthroughTaps((value) => value + 1)
    }
    return [gesture]
  }, [])

  const toggleSchemeTap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      const next = Appearance.getColorScheme() === 'dark' ? 'light' : 'dark'
      Appearance.setColorScheme(next)
    }
    return [gesture]
  }, [])

  const isDark = colorScheme === 'dark'
  const cardBg = isDark ? '#1e293b' : '#ffffff'
  const primaryText = isDark ? '#f8fafc' : '#111827'
  const secondaryText = isDark ? '#cbd5e1' : '#475569'
  const borderCol = isDark ? '#334155' : '#d7deea'

  return (
    <View layout={{ flex: 1, padding: 20, gap: 14 }}>
      <View
        style={{ background: cardBg, cornerRadius: 12, borderColor: borderCol }}
        layout={{ padding: 14, gap: 12, borderWidth: 1 }}
      >
        <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text fontSize={16} fontWeight="bold" color={primaryText}>
            {`Transforms & Hit Testing (${colorScheme})`}
          </Text>
          <View
            style={{ background: '#4f46e5', cornerRadius: 8 }}
            layout={{ paddingVertical: 6, paddingHorizontal: 12 }}
            gestureRecognizers={toggleSchemeTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              Toggle Dark Mode
            </Text>
          </View>
        </View>
        <View layout={{ flexDirection: 'row', alignItems: 'center', height: 88, paddingLeft: 12, gap: 28 }}>
          <View
            style={{
              background: '#dbeafe',
              cornerRadius: 8,
              borderColor: '#2563eb',
              rotate: 15,
              scale: 1.15,
            }}
            layout={{ width: 96, height: 48, justifyContent: 'center', alignItems: 'center', borderWidth: 2 }}
          >
            <Text fontSize={12} fontWeight="semibold" color="#1e40af">
              Rot 15 / 1.15x
            </Text>
          </View>
          <View
            style={{
              background: '#16a34a',
              cornerRadius: 8,
              translateX: 140,
            }}
            layout={{ width: 140, height: 42, justifyContent: 'center', alignItems: 'center' }}
            gestureRecognizers={shiftedTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              {`Shifted Tap: ${shiftedTaps}`}
            </Text>
          </View>
        </View>
      </View>

      <View
        style={{ background: cardBg, cornerRadius: 12, borderColor: borderCol }}
        layout={{ padding: 14, gap: 10, borderWidth: 1 }}
      >
        <Text fontSize={16} fontWeight="bold" color={primaryText}>
          Typography, Wrapping, Alignment, RTL & Text Gestures
        </Text>
        <View layout={{ flexDirection: 'row', gap: 14 }}>
          <View
            style={{ background: isDark ? '#0f172a' : '#f1f5f9', cornerRadius: 8 }}
            layout={{ width: 180, padding: 8, gap: 6 }}
          >
            <Text fontSize={13} color={primaryText} numberOfLines={1} ellipsizeMode="tail">
              Single line text that must truncate cleanly with ellipsis
            </Text>
            <Text fontSize={13} color={secondaryText} numberOfLines={2} ellipsizeMode="tail">
              Two line wrapped paragraph that wraps across two full lines before truncating cleanly at the end
            </Text>
            <Text fontSize={13} color={primaryText} lineHeight={24} textAlign="center">
              Centered lineHeight 24
            </Text>
            <Text fontSize={14} color={primaryText} textAlign="end">
              مرحبا بالعالم RTL
            </Text>
          </View>
          <View layout={{ flex: 1, gap: 10 }}>
            <Text
              fontSize={14}
              fontWeight="semibold"
              color="#2563eb"
              gestureRecognizers={textTap}
            >
              {`Interactive Text Taps: ${textTaps}`}
            </Text>
            <View
              style={{ background: '#0ea5e9', cornerRadius: 8 }}
              layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
              gestureRecognizers={passthroughTap}
            >
              <Text fontSize={13} fontWeight="semibold" color="#ffffff">
                {`Plain Text Passthrough: ${passthroughTaps}`}
              </Text>
            </View>
          </View>
        </View>
      </View>
    </View>
  )
}
