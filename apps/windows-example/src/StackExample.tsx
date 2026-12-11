import { useEffect, useMemo, useState } from 'react'
import { createStackNavigator, SharedElement, useNavigation, useRoute, type StackNavigationProp } from 'nitro-ui-navigation'
import { renderRoot, TapGestureRecognizer, Text, TextInput, useRootContext, View, ViewController } from 'nitro-ui-renderer'
import { probeActions, probeState } from './probeState'
import { useExampleTheme } from './theme'

type StackParams = {
  StackHome: undefined
  Detail: { n: number }
  Sheet: undefined
  SmallSheet: undefined
  Hero: undefined
}

const Stack = createStackNavigator<StackParams>()

/**
 * A stack inside the Stack tab: a home screen keeping a tap count, detail screens to push, replace and pop, a modal screen
 * in a sheet (and a half-height one over it), a screen sharing an element with the home screen, and a view controller
 * presented over the window. The self-test drives it
 * through the buttons (UI Automation and real input) and the probe actions below.
 */
export function StackExample() {
  return (
    <Stack.Navigator>
      <Stack.Screen name="StackHome" component={StackHome} options={{ title: 'Stack home' }} />
      <Stack.Screen name="Detail" component={DetailScreen} options={({ route }) => ({ title: `Detail ${route.params.n}` })} />
      <Stack.Screen name="Sheet" component={SheetScreen} options={{ presentation: 'modal', title: 'Sheet screen' }} />
      <Stack.Screen
        name="SmallSheet"
        component={SmallSheetScreen}
        options={{ presentation: 'modal', title: 'Small sheet', sheetAllowedDetents: [0.4, 1], sheetGrabberVisible: true, sheetCornerRadius: 16 }}
      />
      <Stack.Screen name="Hero" component={HeroScreen} options={{ title: 'Hero', sharedElementId: 'hero' }} />
    </Stack.Navigator>
  )
}

type Navigation = StackNavigationProp<StackParams>

/** The routes on the stack, bottom first: `StackHome,Detail 1,Sheet`. */
function useRecordRoutes() {
  const navigation = useNavigation<Navigation>()
  useEffect(() => {
    const record = () => {
      const state = navigation.getState()
      probeState.stack.routes = state.routes.map((route) => (route.name === 'Detail' ? `Detail ${(route.params as { n: number }).n}` : route.name)).join(',')
    }
    record()
    return navigation.addListener('state', record)
  }, [navigation])
}

function useTap(onTap: () => void) {
  return useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = onTap
    return [gesture]
    // The buttons' handlers use only values that stay the same while a screen is mounted.
  }, [])
}

function Button({ label, onTap }: { label: string; onTap: () => void }) {
  const theme = useExampleTheme()
  const gestures = useTap(onTap)
  return (
    <View style={{ background: theme.chip, cornerRadius: 10, borderColor: theme.border }} layout={{ paddingVertical: 8, paddingHorizontal: 16, borderWidth: 1 }} gestureRecognizers={gestures}>
      <Text fontSize={14} fontWeight="semibold" color={theme.textStrong}>
        {label}
      </Text>
    </View>
  )
}

let nextDetail = 1

/** The content of a view controller presented over the window: closes itself, or presents another one over it. */
function PresentedContent({ controller, depth }: { controller: ViewController; depth: number }) {
  const theme = useExampleTheme()
  useEffect(() => {
    const subscription = controller.addOnKeyPressedListener('j', [], () => {
      probeState.stack.presentedJ++
    })
    return () => subscription.remove()
  }, [controller])
  return (
    <View style={{ background: theme.card }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 12, alignItems: 'flex-start' }}>
      <Text fontSize={20} fontWeight="bold" color={theme.textStrong}>
        {`Presented ${depth}`}
      </Text>
      <Button label={`Dismiss presented ${depth}`} onTap={() => dismissFrom(controller)} />
      <Button label={`Present over ${depth}`} onTap={() => present(controller, true, depth + 1)} />
    </View>
  )
}

/** Presents a new controller from `from`, counting its completion in `probeState.stack`. */
function present(from: ViewController, animated: boolean, depth = 1): ViewController | undefined {
  const other = new ViewController()
  renderRoot(<PresentedContent controller={other} depth={depth} />, other)
  try {
    from.present(other, animated, () => {
      probeState.stack.presentCompletions++
    })
    probeState.stack.presentError = ''
    return other
  } catch (error) {
    probeState.stack.presentError = error instanceof Error ? error.message : String(error)
    return undefined
  }
}

function dismissFrom(controller: ViewController, animated = true) {
  controller.dismiss(animated, () => {
    probeState.stack.dismissCompletions++
  })
}

function StackHome() {
  const theme = useExampleTheme()
  const navigation = useNavigation<Navigation>()
  const controller = useRootContext()
  const [taps, setTaps] = useState(0)
  useRecordRoutes()
  useEffect(() => {
    probeState.stack.homeTaps = taps
  }, [taps])
  useEffect(() => {
    // The home screen's controller hears J while nothing is presented over it.
    const subscription = controller.addOnKeyPressedListener('j', [], () => {
      probeState.stack.screenJ++
    })
    let presented: ViewController | undefined
    probeActions.stackPush = () => navigation.push('Detail', { n: nextDetail++ })
    // The top screen, not this one: without a source, a replace acts on the focused route.
    probeActions.stackReplace = () => navigation.dispatch({ type: 'REPLACE', payload: { name: 'Detail', params: { n: nextDetail++ } }, source: undefined })
    probeActions.stackPop = () => navigation.goBack()
    probeActions.stackPopToTop = () => navigation.dispatch({ type: 'POP_TO_TOP' })
    probeActions.stackSheet = () => navigation.navigate('Sheet')
    probeActions.stackSmallSheet = () => navigation.navigate('SmallSheet')
    probeActions.stackHero = () => navigation.navigate('Hero')
    probeActions.stackPresent = (animated = 1) => {
      presented = present(controller, animated !== 0)
    }
    // From the presenting side, and from the presented side (UIKit's two ways); with nothing presented, at once.
    probeActions.stackDismissFromPresenter = (animated = 1) => dismissFrom(controller, animated !== 0)
    probeActions.stackDismissFromPresented = (animated = 1) => {
      if (presented !== undefined) dismissFrom(presented, animated !== 0)
    }
    probeActions.stackPresentTwice = () => {
      // The same controller twice: the second present must throw, and complete nothing.
      const other = present(controller, false)
      if (other === undefined) return
      try {
        controller.present(other, false, () => {
          probeState.stack.presentCompletions++
        })
        probeState.stack.presentError = 'presented twice'
      } catch (error) {
        probeState.stack.presentError = error instanceof Error ? error.message : String(error)
      }
      presented = other
    }
    return () => {
      subscription.remove()
      for (const name of ['stackPush', 'stackReplace', 'stackPop', 'stackPopToTop', 'stackSheet', 'stackSmallSheet', 'stackHero', 'stackPresent', 'stackDismissFromPresenter', 'stackDismissFromPresented', 'stackPresentTwice']) {
        delete probeActions[name]
      }
    }
  }, [controller, navigation])
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 12, alignItems: 'flex-start' }}>
      <Text fontSize={16} color={theme.textStrong}>{`Home taps: ${taps}`}</Text>
      {/* Has focus while a sheet opens over it in the self-test, which checks focus comes back to it. */}
      <TextInput placeholder="Stack note" layout={{ width: 240 }} />
      <Button label="Count on home" onTap={() => setTaps((current) => current + 1)} />
      <Button label="Push detail" onTap={() => navigation.push('Detail', { n: nextDetail++ })} />
      <Button label="Open sheet" onTap={() => navigation.navigate('Sheet')} />
      <Button label="Present controller" onTap={() => present(controller, true)} />
      <SharedElement id="hero">
        <HeroBadge width={96} height={48} />
      </SharedElement>
    </View>
  )
}

function DetailScreen() {
  const theme = useExampleTheme()
  const navigation = useNavigation<Navigation>()
  const route = useRoute()
  const n = (route.params as { n: number }).n
  useRecordRoutes()
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 12, alignItems: 'flex-start' }}>
      <Text fontSize={16} color={theme.textStrong}>{`Detail content ${n}`}</Text>
      <Button label="Push another" onTap={() => navigation.push('Detail', { n: nextDetail++ })} />
      <Button label="Replace detail" onTap={() => navigation.replace('Detail', { n: nextDetail++ })} />
      <Button label="Pop to top" onTap={() => navigation.dispatch({ type: 'POP_TO_TOP' })} />
    </View>
  )
}

/** The view that moves between the home screen and the Hero screen. */
function HeroBadge({ width, height }: { width: number; height: number }) {
  return (
    <View style={{ background: '#2563eb', cornerRadius: 12 }} layout={{ width, height, justifyContent: 'center', alignItems: 'center' }}>
      <Text fontSize={13} fontWeight="semibold" color="#ffffff">
        Hero
      </Text>
    </View>
  )
}

function HeroScreen() {
  const theme = useExampleTheme()
  useRecordRoutes()
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 12, alignItems: 'center' }}>
      <Text fontSize={16} color={theme.textStrong}>Hero content</Text>
      <SharedElement id="hero">
        <HeroBadge width={240} height={120} />
      </SharedElement>
    </View>
  )
}

function SheetScreen() {
  const theme = useExampleTheme()
  const navigation = useNavigation<Navigation>()
  useRecordRoutes()
  return (
    <View style={{ background: theme.card }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 12, alignItems: 'flex-start' }}>
      <Text fontSize={16} color={theme.textStrong}>Sheet content</Text>
      <Button label="Open small sheet" onTap={() => navigation.navigate('SmallSheet')} />
      <Button label="Close sheet" onTap={() => navigation.goBack()} />
    </View>
  )
}

function SmallSheetScreen() {
  const theme = useExampleTheme()
  useRecordRoutes()
  return (
    <View style={{ background: theme.card }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 12 }}>
      <Text fontSize={16} color={theme.textStrong}>Small sheet content</Text>
    </View>
  )
}
