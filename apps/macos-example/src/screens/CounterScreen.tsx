import { useEffect, useMemo, useState } from 'react'
import { Platform } from 'nitro-ui-macos'
import { Application, TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'
import { Widgets } from 'nitro-ui-widgets'
import { useExampleTheme } from '../theme'

export function CounterScreen() {
  const theme = useExampleTheme()
  const [count, setCount] = useState(0)

  // The count starts at 0 on each launch; the widget keeps the last one until the first tap.
  useEffect(() => {
    if (count > 0) Widgets.setData('counter', { count: count, updated: Date.now() })
  }, [count])

  const incrementTap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      setCount((current) => current + 1)
    }
    return [gesture]
  }, [])

  const reloadTap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      Application.reloadRuntime()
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
      layout={{
        flex: 1,
        flexDirection: 'column',
        padding: 24,
        gap: 16,
      }}
    >
      <View
        style={{
          background: theme.surface,
          cornerRadius: 16,
          borderColor: theme.border,
        }}
        layout={{
          flex: 1,
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          padding: 24,
          gap: 14,
          borderWidth: 1,
        }}
      >
        <Text fontSize={26} fontWeight="bold" color={theme.textStrong}>
          NitroUI for macOS
        </Text>
        <Text fontSize={14} color={theme.textMuted}>
          {subtitle}
        </Text>
        <View
          style={{
            background: '#eef2ff',
            cornerRadius: 12,
          }}
          layout={{
            paddingVertical: 12,
            paddingHorizontal: 24,
          }}
        >
          <Text fontSize={22} fontWeight="semibold" color="#1e3a8a">
            {`Count: ${count}`}
          </Text>
        </View>
        <View
          layout={{
            flexDirection: 'row',
            gap: 12,
          }}
        >
          <View
            style={{
              background: '#2563eb',
              cornerRadius: 10,
            }}
            layout={{
              paddingVertical: 10,
              paddingHorizontal: 20,
            }}
            gestureRecognizers={incrementTap}
          >
            <Text fontSize={14} fontWeight="semibold" color="#ffffff">
              Increment Counter
            </Text>
          </View>
          <View
            style={{
              background: '#0f172a',
              cornerRadius: 10,
            }}
            layout={{
              paddingVertical: 10,
              paddingHorizontal: 18,
            }}
            gestureRecognizers={reloadTap}
          >
            <Text fontSize={14} fontWeight="semibold" color="#ffffff">
              Reload Runtime
            </Text>
          </View>
        </View>
      </View>
      <View
        style={{
          background: theme.chip,
          cornerRadius: 10,
        }}
        layout={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          paddingVertical: 10,
          paddingHorizontal: 16,
        }}
      >
        <Text fontSize={13} color={theme.textSecondary}>
          Resize this window to verify Starlight flex relayout
        </Text>
        <Text fontSize={13} fontWeight="medium" color={theme.text}>
          {`Taps: ${count}`}
        </Text>
      </View>
    </View>
  )
}
