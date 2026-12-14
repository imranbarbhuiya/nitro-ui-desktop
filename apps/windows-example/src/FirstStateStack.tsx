import { createRef, type ComponentProps, type ComponentRef } from 'react'
import { createStackNavigator, NavigationContainer } from 'nitro-ui-navigation'
import { renderRoot, Text, View, ViewController } from 'nitro-ui-renderer'
import { probeState } from './probeState'
import { useExampleTheme } from './theme'

type FirstStateParams = {
  FirstHome: undefined
  FirstSheet: undefined
}

const First = createStackNavigator<FirstStateParams>()

type InitialState = NonNullable<ComponentProps<typeof NavigationContainer>['initialState']>

/** The screens a link opens, as an app's own link handler builds them: each path segment one screen over the last. */
const screensForPath: Record<string, keyof FirstStateParams> = { home: 'FirstHome', sheet: 'FirstSheet' }

/** A partial state, as from a deep link: `home/sheet` is the home screen with the modal sheet over it. */
function stateFromPath(path: string): InitialState {
  return { routes: path.split('/').map((segment) => ({ name: screensForPath[segment] ?? 'FirstHome' })) }
}

/** The state the container had when it last showed its sheet, as an app persists it (JSON) to restore it on launch. */
let savedState: string | undefined

function FirstHome() {
  const theme = useExampleTheme()
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, padding: 24 }}>
      <Text fontSize={16} color={theme.textStrong}>
        First-state home
      </Text>
    </View>
  )
}

function FirstSheet() {
  const theme = useExampleTheme()
  return (
    <View style={{ background: theme.card }} layout={{ flex: 1, padding: 24 }}>
      <Text fontSize={16} color={theme.textStrong}>
        First-state sheet content
      </Text>
    </View>
  )
}

let presented: ViewController | undefined

/**
 * Presents a view controller with a stack whose first state already has a modal screen over its home screen: from a deep
 * link (`mode` 1, a partial state) or restored from the state saved the last time (`mode` 2, the full state as JSON).
 */
export function presentFirstStateStack(over: ViewController, mode: number): void {
  const initialState = mode === 2 && savedState !== undefined ? (JSON.parse(savedState) as InitialState) : stateFromPath('home/sheet')
  probeState.firstState.restored = mode === 2 && savedState !== undefined ? 1 : 0
  const container = createRef<ComponentRef<typeof NavigationContainer>>()
  const controller = new ViewController()
  presented = controller
  const onStateChange = () => {
    const state = container.current?.getRootState()
    if (state === undefined) return
    probeState.firstState.routes = state.routes.map((route) => route.name).join(',')
    savedState = JSON.stringify(state)
  }
  renderRoot(
    <NavigationContainer ref={container} initialState={initialState} onReady={onStateChange} onStateChange={onStateChange}>
      <First.Navigator>
        <First.Screen name="FirstHome" component={FirstHome} options={{ title: 'First-state home' }} />
        <First.Screen name="FirstSheet" component={FirstSheet} options={{ presentation: 'modal', title: 'First-state sheet' }} />
      </First.Navigator>
    </NavigationContainer>,
    controller,
  )
  over.present(controller, false, () => {
    probeState.firstState.presented++
  })
}

/** Dismisses the controller `presentFirstStateStack` presented, with the stack and its sheet. */
export function dismissFirstStateStack(): void {
  presented?.dismiss(false, () => {
    probeState.firstState.dismissed++
  })
  presented = undefined
}
