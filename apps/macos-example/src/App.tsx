import { useMemo, useState } from 'react'
import { Platform } from 'nitro-ui-core'
import { TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'

export function App() {
  const [count, setCount] = useState(0)

  const incrementTap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      setCount((current) => current + 1)
    }
    return [gesture]
  }, [])

  const subtitle = Platform.select({
    ios: 'Running on iOS',
    android: 'Running on Android',
    macos: 'Native AppKit host',
  })

  return (
    <View
      style={{ background: '#f3f5f9' }}
      layout={{
        flex: 1,
        flexDirection: 'column',
        padding: 32,
        gap: 20,
      }}
    >
      <View
        style={{
          background: '#ffffff',
          cornerRadius: 16,
          borderColor: '#d7deea',
        }}
        layout={{
          flex: 1,
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          padding: 28,
          gap: 16,
          borderWidth: 1,
        }}
      >
        <Text fontSize={28} fontWeight="bold" color="#111827">
          NitroUI for macOS
        </Text>
        <Text fontSize={14} color="#4b5563">
          {subtitle}
        </Text>
        <View
          style={{
            background: '#eef2ff',
            cornerRadius: 12,
          }}
          layout={{
            paddingVertical: 14,
            paddingHorizontal: 28,
            marginTop: 4,
          }}
        >
          <Text fontSize={24} fontWeight="semibold" color="#1e3a8a">
            {`Count: ${count}`}
          </Text>
        </View>
        <View
          style={{
            background: '#2563eb',
            cornerRadius: 10,
          }}
          layout={{
            paddingVertical: 12,
            paddingHorizontal: 24,
            marginTop: 4,
          }}
          gestureRecognizers={incrementTap}
        >
          <Text fontSize={15} fontWeight="semibold" color="#ffffff">
            Increment Counter
          </Text>
        </View>
      </View>
      <View
        style={{
          background: '#e5ebf5',
          cornerRadius: 10,
        }}
        layout={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          paddingVertical: 12,
          paddingHorizontal: 18,
        }}
      >
        <Text fontSize={13} color="#374151">
          Resize this window to verify Starlight flex relayout
        </Text>
        <Text fontSize={13} fontWeight="medium" color="#1f2937">
          {`Taps: ${count}`}
        </Text>
      </View>
    </View>
  )
}
