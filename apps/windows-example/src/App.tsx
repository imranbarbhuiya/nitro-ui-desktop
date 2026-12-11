import { useMemo, useState } from 'react'
import { isLiquidGlassSupported, LiquidGlassView } from 'nitro-ui-glass'
import { createBottomTabNavigator, NavigationContainer } from 'nitro-ui-navigation'
import { Application, Image, MaskedView, TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'
import abelFont from './assets/Abel-Regular.ttf'
import logo from './assets/logo.svg'
import { GesturesScreen } from './GesturesScreen'
import { InputScreen } from './InputScreen'
import { MotionScreen } from './MotionScreen'
import { ScrollScreen } from './ScrollScreen'
import { useExampleTheme } from './theme'

const Tab = createBottomTabNavigator()

/** The Counter screen, a Gallery screen with an image and a glass card, and the Scroll, Input, Gestures and Motion screens. */
export function App() {
  return (
    <NavigationContainer>
      <Tab.Navigator>
        <Tab.Screen name="Counter" component={CounterScreen} />
        <Tab.Screen name="Gallery" component={GalleryScreen} />
        <Tab.Screen name="Scroll" component={ScrollScreen} />
        <Tab.Screen name="Input" component={InputScreen} />
        <Tab.Screen name="Gestures" component={GesturesScreen} />
        <Tab.Screen name="Motion" component={MotionScreen} />
      </Tab.Navigator>
    </NavigationContainer>
  )
}

/**
 * An SVG image, a Liquid Glass card (a plain rounded card where glass is unsupported, as on Windows), a label in a
 * bundled font and a paragraph cut at three lines, which the self-test checks render.
 */
/** The gradient the Gallery's masked views show through a pill and through text. */
const maskGradient = {
  type: 'linear-gradient' as const,
  colors: ['#2563eb', '#9333ea', '#ec4899'],
  start: { x: 0, y: 0.5 },
  end: { x: 1, y: 0.5 },
}

function GalleryScreen() {
  const theme = useExampleTheme()
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', justifyContent: 'center', alignItems: 'center', padding: 24, gap: 16 }}>
      <Image image={logo} layout={{ width: 112, height: 50 }} />
      <LiquidGlassView style={{ cornerRadius: 22, background: isLiquidGlassSupported ? undefined : theme.chip }} layout={{ paddingVertical: 12, paddingHorizontal: 20 }}>
        <Text fontSize={14} fontWeight="semibold" color={theme.textStrong}>
          Glass card
        </Text>
      </LiquidGlassView>
      <Text font={abelFont} fontSize={22} color={theme.textStrong}>
        Abel Regular
      </Text>
      <Text fontSize={13} numberOfLines={3} color={theme.textMuted} layout={{ width: 220 }}>
        A bundled font from the app's assets, and a paragraph that wraps onto more lines than the three it may show, so it
        ends in an ellipsis.
      </Text>
      <View layout={{ flexDirection: 'row', gap: 20, alignItems: 'center' }}>
        <MaskedView layout={{ width: 140, height: 54 }} maskElement={<View style={{ background: '#000000', cornerRadius: 27 }} layout={{ flex: 1 }} />}>
          <View style={{ background: maskGradient }} layout={{ flex: 1 }} />
        </MaskedView>
        <MaskedView
          layout={{ width: 220, height: 54 }}
          maskElement={
            <View layout={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
              <Text fontSize={32} fontWeight="bold" color="#000000">
                NITRO UI
              </Text>
            </View>
          }
        >
          <View style={{ background: maskGradient }} layout={{ flex: 1 }} />
        </MaskedView>
      </View>
    </View>
  )
}

/** The Counter screen: a light/dark-aware card, a count label, and a tappable "Increment Counter" button. */
function CounterScreen() {
  const theme = useExampleTheme()
  const [count, setCount] = useState(0)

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
        <View style={{ background: theme.chip, cornerRadius: 10, borderColor: theme.border }} layout={{ paddingVertical: 10, paddingHorizontal: 20, borderWidth: 1 }} gestureRecognizers={reloadTap}>
          <Text fontSize={14} fontWeight="semibold" color={theme.textStrong}>
            Reload Runtime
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
