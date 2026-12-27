import { useEffect, useMemo, useRef, useState } from 'react'
import { isLiquidGlassSupported, LiquidGlassView } from 'nitro-ui-glass'
import { createBottomTabNavigator, NavigationContainer } from 'nitro-ui-navigation'
import { Application, Image, MaskedView, TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'
import { Fonts, type Image as NativeImage, type Label } from 'nitro-ui-renderer/hybrids'
import abelFont from './assets/Abel-Regular.ttf'
import logo from './assets/logo.svg'
import counterIcon from './assets/tab-counter.svg'
import templateIcon from './assets/tab-template.svg'
import { DesktopScreen } from './DesktopScreen'
import { DevLoopProbe } from './DevLoopProbe'
import { GesturesScreen } from './GesturesScreen'
import { ImagesScreen } from './ImagesScreen'
import { InputScreen } from './InputScreen'
import { ListExample } from './ListExample'
import { MotionScreen } from './MotionScreen'
import { NestingScreen } from './NestingScreen'
import { probeActions, probeState } from './probeState'
import { ScrollScreen } from './ScrollScreen'
import { ShadowsScreen } from './ShadowsScreen'
import { SplitExample } from './SplitExample'
import { StackExample } from './StackExample'
import { useExampleTheme } from './theme'

const Tab = createBottomTabNavigator()

/** The tab bar colors the self-test sets and takes away. */
const tabColors = {
  tabBarActiveTintColor: '#c026d3',
  tabBarInactiveTintColor: '#0f766e',
  tabBarBackgroundColor: '#fef3c7',
  tabBarActiveIndicatorColor: '#dc2626',
}
const noTabColors = {}
const recordTabPress = ({ route }: { route: { name: string } }) => ({
  tabPress: () => {
    probeState.tabs.presses += `${route.name},`
  },
})

/** The example screens, navigation demos, dev loop probe and desktop tools. */
export function App() {
  // The Stack tab's icon, a decoded image the self-test sets (1: the logo, 2: a one-color icon) and takes away (the Counter
  // tab's is a bundled image's loader).
  const [hasTabColors, setHasTabColors] = useState(false)
  const [stackIcon, setStackIcon] = useState<NativeImage | undefined>(undefined)
  useEffect(() => {
    probeActions.stackTabIcon = (shown) => {
      if (shown === 0) {
        setStackIcon(undefined)
        return
      }
      const image = shown === 2 ? templateIcon : logo
      image.loadImage().then(setStackIcon, (error: unknown) => console.error(error))
    }
    probeActions.tabColors = (on) => setHasTabColors(on !== 0)
    return () => {
      delete probeActions.stackTabIcon
      delete probeActions.tabColors
    }
  }, [])
  return (
    <NavigationContainer>
      <Tab.Navigator screenOptions={hasTabColors ? tabColors : noTabColors} screenListeners={recordTabPress}>
        <Tab.Screen name="Counter" component={CounterScreen} options={{ tabBarIcon: counterIcon }} />
        <Tab.Screen name="Gallery" component={GalleryScreen} />
        <Tab.Screen name="Desktop" component={DesktopScreen} />
        <Tab.Screen name="Scroll" component={ScrollScreen} />
        <Tab.Screen name="Input" component={InputScreen} />
        <Tab.Screen name="Gestures" component={GesturesScreen} />
        <Tab.Screen name="Motion" component={MotionScreen} />
        <Tab.Screen name="Nesting" component={NestingScreen} />
        <Tab.Screen name="Images" component={ImagesScreen} />
        <Tab.Screen name="Stack" component={StackExample} options={{ tabBarIcon: stackIcon }} />
        <Tab.Screen name="Split" component={SplitExample} />
        <Tab.Screen name="List" component={ListExample} />
        <Tab.Screen name="Shadows" component={ShadowsScreen} />
        <Tab.Screen name="Dev" component={DevLoopProbe} />
      </Tab.Navigator>
    </NavigationContainer>
  )
}

/**
 * An SVG image, a Liquid Glass card over stripes (acrylic on Windows; a plain rounded card where glass is unsupported), a label in a
 * bundled font and a paragraph cut at three lines, which the self-test checks render.
 */
/** The gradient the Gallery's masked views show through a pill and through text. */
const maskGradient = {
  type: 'linear-gradient' as const,
  colors: ['#2563eb', '#9333ea', '#ec4899'],
  start: { x: 0, y: 0.5 },
  end: { x: 1, y: 0.5 },
}

/** Names `Text.font` must refuse before touching the file system: path separators, a drive, a UNC host (one that cannot exist). */
const notFontNames = ['..\\..\\nitro-selftest', 'C:\\nitro-selftest', '\\\\nitro-selftest.invalid\\share\\font', 'fonts/nitro-selftest', '..', 'Abel,nitro-selftest', 'Abel#nitro-selftest']
/** A name too long for a path: no font has it (and looking for one must not throw a file system error). */
const longFontName = 'n'.repeat(5000)

/** What the Gallery's glass card can show, by the index the self-test's probe actions take. */
const glassEffects = ['regular', 'clear', 'none'] as const
const glassSchemes = ['system', 'light', 'dark'] as const
const glassStripes = ['#ef4444', '#f59e0b', '#22c55e', '#06b6d4', '#2563eb', '#9333ea', '#ec4899']

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

function GalleryScreen() {
  const theme = useExampleTheme()
  const abelRef = useRef<Label | null>(null)
  useEffect(() => {
    // Through the JS bindings, for the native self-test: names that are not font names, and bytes that are not a font.
    probeActions.galleryFonts = () => {
      const label = abelRef.current
      if (label == null) {
        throw new Error('The Abel label is not mounted.')
      }
      const original = label.font
      const refusals = notFontNames.map((name) => {
        try {
          label.font = name
          return `${name}: accepted`
        } catch (error) {
          return `${name}: ${errorMessage(error)}`
        }
      })
      try {
        label.font = longFontName
        probeState.fonts.longName = 'accepted'
      } catch (error) {
        probeState.fonts.longName = errorMessage(error)
      }
      label.font = original
      probeState.fonts.refusals = refusals.join('\n')
      try {
        Fonts.registerFont('nitro-selftest-invalid', new Uint8Array(64).fill(7).buffer)
        probeState.fonts.invalid = 'accepted'
      } catch (error) {
        probeState.fonts.invalid = errorMessage(error)
      }
    }
    return () => {
      delete probeActions.galleryFonts
    }
  }, [])
  const [glass, setGlass] = useState({ effect: 0, tinted: false, scheme: 0, animated: true })
  useEffect(() => {
    // For the self-test: the glass card's effect, tint, color scheme and animation.
    probeActions.glassEffect = (index = 0) => setGlass((current) => ({ ...current, effect: index }))
    probeActions.glassTint = (on = 1) => setGlass((current) => ({ ...current, tinted: on !== 0 }))
    probeActions.glassScheme = (index = 0) => setGlass((current) => ({ ...current, scheme: index }))
    probeActions.glassAnimated = (on = 1) => setGlass((current) => ({ ...current, animated: on !== 0 }))
    return () => {
      delete probeActions.glassEffect
      delete probeActions.glassTint
      delete probeActions.glassScheme
      delete probeActions.glassAnimated
    }
  }, [])
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', alignItems: 'center', padding: 24, gap: 16 }}>
      {/* The masked views first, from the top: the self-test samples them at an emulated 200% in a 1024x768 display's space. */}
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
      <Image image={logo} layout={{ width: 112, height: 50 }} />
      {/* Stripes under the glass card, which it blurs. */}
      <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', width: 280 }}>
        <View layout={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, flexDirection: 'row' }}>
          {glassStripes.map((color) => (
            <View key={color} style={{ background: color }} layout={{ flex: 1 }} />
          ))}
        </View>
        <LiquidGlassView
          interactive
          effect={glassEffects[glass.effect]}
          tintColor={glass.tinted ? '#2563eb99' : undefined}
          colorScheme={glassSchemes[glass.scheme]}
          animated={glass.animated}
          style={{ cornerRadius: 22, background: isLiquidGlassSupported ? undefined : theme.chip }}
          layout={{ paddingVertical: 12, paddingHorizontal: 20 }}
        >
          <Text fontSize={14} fontWeight="semibold" color={theme.textStrong}>
            Glass card
          </Text>
        </LiquidGlassView>
      </View>
      <Text ref={abelRef} font={abelFont} fontSize={22} color={theme.textStrong}>
        Abel Regular
      </Text>
      <Text fontSize={13} numberOfLines={3} color={theme.textMuted} layout={{ width: 220 }}>
        A bundled font from the app's assets, and a paragraph that wraps onto more lines than the three it may show, so it
        ends in an ellipsis.
      </Text>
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
