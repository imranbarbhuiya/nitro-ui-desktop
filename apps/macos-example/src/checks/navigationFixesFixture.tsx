import { useEffect } from 'react'
import {
  createBottomTabNavigator,
  createStackNavigator,
  NavigationContainer,
  type StackNavigationProp,
  type TabNavigationProp,
} from 'nitro-ui-navigation'
import { Text, useRootContext, View } from 'nitro-ui-renderer'

type FirstParams = { FirstHome: undefined; FirstDetail: undefined; FirstSheet: undefined }
type SecondParams = { SecondHome: undefined; SecondDetail: undefined }
type InnerParams = { InnerHome: undefined; InnerDetail: undefined }
type TabParams = { First: undefined; Second: undefined }

const Tabs = createBottomTabNavigator<TabParams>()
const FirstStack = createStackNavigator<FirstParams>()
const SecondStack = createStackNavigator<SecondParams>()
const InnerStack = createStackNavigator<InnerParams>()

/** Key presses each screen's listener received, by screen. */
const keyPresses: Record<string, number> = {}
const actions: Record<string, () => void> = {}

interface StackState {
  getState: () => { routes: readonly { name: string }[] }
}
const stacks: Record<string, StackState> = {}

declare global {
  var __nitroMountNavigationFixes: ((mounted: boolean) => void) | undefined
  var __nitroNavigationFixesBridge:
    | {
        run: (action: string) => string
        snapshot: () => string
      }
    | undefined
}

globalThis.__nitroNavigationFixesBridge = {
  run: (action) => {
    const handler = actions[action]
    if (handler === undefined) return `error:missing action ${action}`
    handler()
    return 'ok'
  },
  snapshot: () => {
    const routes: Record<string, string[]> = {}
    for (const [name, stack] of Object.entries(stacks)) {
      routes[name] = stack.getState().routes.map((route) => route.name)
    }
    return JSON.stringify({ keyPresses, routes })
  },
}

/** Counts presses of `key` that reach this screen's view controller. */
function useKeyCounter(name: string, key: string) {
  const controller = useRootContext()
  useEffect(() => {
    const subscription = controller.addOnKeyPressedListener(key, [], () => {
      keyPresses[name] = (keyPresses[name] ?? 0) + 1
    })
    return () => {
      subscription.remove()
    }
  }, [controller, name, key])
}

function Screen({ label }: { label: string }) {
  return (
    <View layout={{ flex: 1, padding: 16 }}>
      <Text fontSize={14}>{label}</Text>
    </View>
  )
}

function FirstHome({ navigation }: { navigation: StackNavigationProp<FirstParams, 'FirstHome'> }) {
  useKeyCounter('firstHome', 'k')
  useEffect(() => {
    stacks.first = navigation
    actions.firstPush = () => navigation.push('FirstDetail')
    actions.firstOpenSheet = () => navigation.push('FirstSheet')
    actions.firstPopToTop = () => navigation.popToTop()
    const tabs = navigation.getParent<TabNavigationProp<TabParams>>()
    actions.showFirstTab = () => tabs?.jumpTo('First')
    actions.showSecondTab = () => tabs?.jumpTo('Second')
  }, [navigation])
  return <Screen label="NavFix First Home" />
}

function FirstDetail() {
  return <Screen label="NavFix First Detail" />
}

function FirstSheet() {
  useKeyCounter('firstSheet', 'u')
  return <Screen label="NavFix First Sheet" />
}

function SecondHome({ navigation }: { navigation: StackNavigationProp<SecondParams, 'SecondHome'> }) {
  useEffect(() => {
    stacks.second = navigation
    actions.secondPush = () => navigation.push('SecondDetail')
    actions.secondPopToTop = () => navigation.popToTop()
  }, [navigation])
  return <Screen label="NavFix Second Home" />
}

function InnerHome({ navigation }: { navigation: StackNavigationProp<InnerParams, 'InnerHome'> }) {
  useEffect(() => {
    stacks.inner = navigation
    actions.innerPush = () => navigation.push('InnerDetail')
  }, [navigation])
  return <Screen label="NavFix Inner Home" />
}

function InnerDetail() {
  useKeyCounter('innerDetail', 'j')
  return <Screen label="NavFix Inner Detail" />
}

/** A stack inside a stack screen, for checking that shortcuts reach the innermost stack. */
function SecondDetail() {
  return (
    <InnerStack.Navigator initialRouteName="InnerHome">
      <InnerStack.Screen name="InnerHome" component={InnerHome} options={{ title: 'Inner Home' }} />
      <InnerStack.Screen name="InnerDetail" component={InnerDetail} options={{ title: 'Inner Detail' }} />
    </InnerStack.Navigator>
  )
}

function FirstTab() {
  return (
    <FirstStack.Navigator initialRouteName="FirstHome">
      <FirstStack.Screen name="FirstHome" component={FirstHome} options={{ title: 'First Home' }} />
      <FirstStack.Screen
        name="FirstDetail"
        component={FirstDetail}
        options={{ title: 'First Detail' }}
      />
      <FirstStack.Screen
        name="FirstSheet"
        component={FirstSheet}
        options={{ title: 'NavFix Sheet', presentation: 'modal' }}
      />
    </FirstStack.Navigator>
  )
}

function SecondTab() {
  return (
    <SecondStack.Navigator initialRouteName="SecondHome">
      <SecondStack.Screen name="SecondHome" component={SecondHome} options={{ title: 'Second Home' }} />
      <SecondStack.Screen name="SecondDetail" component={SecondDetail} options={{ title: 'Second Detail' }} />
    </SecondStack.Navigator>
  )
}

/** Two tabs, each with its own stack, and a stack nested in the second one. */
export function NavigationFixesFixture() {
  // The fixture's parent listens for the same key as the nested screen; the nested screen must win.
  useKeyCounter('fixtureRoot', 'j')
  return (
    <View layout={{ flex: 1 }}>
      <NavigationContainer>
        <Tabs.Navigator initialRouteName="First">
          <Tabs.Screen name="First" component={FirstTab} options={{ title: 'NavFix First', lazy: false }} />
          <Tabs.Screen name="Second" component={SecondTab} options={{ title: 'NavFix Second', lazy: false }} />
        </Tabs.Navigator>
      </NavigationContainer>
    </View>
  )
}
