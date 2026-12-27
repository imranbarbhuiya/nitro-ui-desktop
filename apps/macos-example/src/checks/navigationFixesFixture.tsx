import { useEffect, useMemo, useRef, useState } from 'react'
import {
  createBottomTabNavigator,
  createSplitNavigator,
  createStackNavigator,
  NavigationContainer,
  type StackNavigationProp,
  type TabNavigationProp,
} from 'nitro-ui-navigation'
import {
  AnimationCurve,
  type Animator,
  Image,
  ScrollView,
  ScrollViewContent,
  TapGestureRecognizer,
  Text,
  TextInput,
  useRootContext,
  View,
  ViewController,
  type ViewRef,
} from 'nitro-ui-renderer'
import { ImageFactory, ImageLoader, type ScrollView as ScrollViewRef } from 'nitro-ui-renderer/hybrids'

type FirstParams = { FirstHome: undefined; FirstDetail: undefined; FirstSheet: undefined }
type SecondParams = { SecondHome: undefined; SecondDetail: undefined }
type InnerParams = { InnerHome: undefined; InnerDetail: undefined }
type ThirdParams = { ThirdHome: undefined }
type SplitParams = { SplitSidebar: undefined; SplitDetail: undefined }
type TabParams = { First: undefined; Second: undefined; Third: undefined }

const Tabs = createBottomTabNavigator<TabParams>()
const FirstStack = createStackNavigator<FirstParams>()
const SecondStack = createStackNavigator<SecondParams>()
const InnerStack = createStackNavigator<InnerParams>()
const ThirdStack = createStackNavigator<ThirdParams>()
const Split = createSplitNavigator<SplitParams>()

/** Key presses each screen's listener received, by screen. */
const keyPresses: Record<string, number> = {}
const actions: Record<string, () => void> = {}
/** Times the image on the second tab asked its loader for the image. */
let imageRequests = 0
/** The tabs pressed since the check last asked, by name. */
let tabPresses: string[] = []
let tapTarget: ViewRef | null = null
let tapTargetTaps = 0
let pivotTarget: ViewRef | null = null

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
        tapTargetY: () => number | undefined
        tapTargetFrame: () => string
        tapTargetTranslationY: () => number | undefined
        tapTargetTaps: () => number
        pivotTargetTranslation: () => string
        takeTabPresses: () => string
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
    return JSON.stringify({ keyPresses, routes, imageRequests })
  },
  tapTargetY: () => tapTarget?.getFrameInWindow().y,
  tapTargetFrame: () => JSON.stringify(tapTarget?.getFrameInWindow() ?? null),
  tapTargetTranslationY: () => tapTarget?.translation.y,
  tapTargetTaps: () => tapTargetTaps,
  takeTabPresses: () => {
    const presses = tabPresses.join(',')
    tabPresses = []
    return presses
  },
  pivotTargetTranslation: () => JSON.stringify(pivotTarget?.translation ?? null),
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

/**
 * An image from a loader that does not cache, so each request from the view is counted. A screen that is hidden keeps
 * the bitmap and does not ask again when it returns.
 */
function CountedImage() {
  const [isShown, setIsShown] = useState(true)
  const loader = useMemo(() => {
    const size = 8
    const image = ImageFactory.loadFromRawPixelData({
      buffer: new Uint8Array(size * size * 4).fill(255).buffer,
      width: size,
      height: size,
      pixelFormat: 'BGRA',
    })
    return new ImageLoader(
      async () => {
        imageRequests++
        return image
      },
      { allowCaching: false },
    )
  }, [])
  useEffect(() => {
    actions.secondRemoveImage = () => setIsShown(false)
  }, [])
  if (isShown === false) return null
  return <Image image={loader} layout={{ width: 64, height: 64 }} />
}

/** Adds actions that turn a view half way round, slowly enough that a check can look at it on the way. */
function addTurnActions(name: 'TapTarget' | 'ScrollTarget', view: ViewRef | ScrollViewRef | null) {
  let animator: Animator | undefined
  actions[`animateTurnOf${name}`] = () => {
    animator = view?.animate(20, AnimationCurve.Linear, () => {
      view.setRotation(180)
    })
    animator?.startAnimation()
  }
  actions[`resetTurnOf${name}`] = () => {
    animator?.stopAnimation(false)
    view?.setRotation(0)
  }
}

/** A scroll view, which applies its transform in code of its own. */
function ScrollTarget() {
  const ref = useRef<ScrollViewRef | null>(null)
  useEffect(() => addTurnActions('ScrollTarget', ref.current), [])
  return (
    <ScrollView ref={ref} layout={{ width: 160, height: 40 }}>
      <ScrollViewContent>
        <Text fontSize={14}>NavFix Scroll Target</Text>
      </ScrollViewContent>
    </ScrollView>
  )
}

/**
 * A view in a color nothing else has, so a check can find it in a picture of the window. Its animations change the
 * rotation or the scale only, so its center has to stay in place.
 */
function PivotTarget() {
  const ref = useRef<ViewRef | null>(null)
  useEffect(() => {
    pivotTarget = ref.current
    // Long enough to be still running after the check took its pictures, which can take two seconds.
    let animator: Animator | undefined
    actions.timingTurnOfPivotTarget = () => {
      animator = pivotTarget?.animate(6, AnimationCurve.Linear, () => {
        pivotTarget?.setRotation(180)
      })
      animator?.startAnimation()
    }
    actions.springTurnOfPivotTarget = () => {
      animator = pivotTarget?.animateSpring(6, 0.8, () => {
        pivotTarget?.setRotation(120)
      })
      animator?.startAnimation()
    }
    actions.scaleOfPivotTarget = () => {
      animator = pivotTarget?.animate(6, AnimationCurve.Linear, () => {
        pivotTarget?.setScale(0.4, 0.4, 1)
      })
      animator?.startAnimation()
    }
    // Half turns, which could go either way round. The scale mirrors the view.
    const addHalfTurn = (name: string, from: number, to: number, scaleX = 1) => {
      actions[`${name}OfPivotTarget`] = () => {
        pivotTarget?.setScale(scaleX, 1, 1)
        pivotTarget?.setRotation(from)
        animator = pivotTarget?.animate(6, AnimationCurve.Linear, () => {
          pivotTarget?.setRotation(to)
        })
        animator?.startAnimation()
      }
    }
    addHalfTurn('halfTurnFrom0', 0, 180)
    addHalfTurn('halfTurnFrom30', 30, 210)
    addHalfTurn('halfTurnFrom45', 45, 225)
    addHalfTurn('halfTurnFrom75', 75, -105)
    addHalfTurn('halfTurnFrom90', 90, 270)
    addHalfTurn('mirroredHalfTurnFrom0', 0, 180, -1)
    addHalfTurn('mirroredHalfTurnFrom30', 30, 210, -1)
    const addChanges = (name: string, changes: () => void) => {
      actions[`${name}OfPivotTarget`] = () => {
        animator = pivotTarget?.animate(6, AnimationCurve.Linear, changes)
        animator?.startAnimation()
      }
    }
    addChanges('turnThenScale', () => {
      pivotTarget?.setRotation(90)
      pivotTarget?.setScale(1.4, 0.6, 1)
    })
    addChanges('scaleThenTurn', () => {
      pivotTarget?.setScale(1.4, 0.6, 1)
      pivotTarget?.setRotation(90)
    })
    addChanges('turnShrinkAndMove', () => {
      pivotTarget?.setRotation(90)
      pivotTarget?.setScale(0.1, 0.1, 1)
      pivotTarget?.setTranslation(60, 0, 0)
    })
    actions.halfTurnOfMovedViewOfPivotTarget = () => {
      pivotTarget?.setTranslation(60, 0, 0)
      animator = pivotTarget?.animate(6, AnimationCurve.Linear, () => {
        pivotTarget?.setRotation(180)
      })
      animator?.startAnimation()
    }
    const addFlip = (direction: string, scaleX: number, scaleY: number) => {
      const flip = () => {
        pivotTarget?.setScale(scaleX, scaleY, 1)
      }
      actions[`flip${direction}OfPivotTarget`] = () => {
        animator = pivotTarget?.animate(6, AnimationCurve.Linear, flip)
        animator?.startAnimation()
      }
      actions[`springFlip${direction}OfPivotTarget`] = () => {
        animator = pivotTarget?.animateSpring(6, 0.5, flip)
        animator?.startAnimation()
      }
    }
    addFlip('Across', -1, 1)
    addFlip('Down', 1, -1)
    const addSpring = (name: string, dampingRatio: number) => {
      actions[`${name}OfPivotTarget`] = () => {
        animator = pivotTarget?.animateSpring(6, dampingRatio, () => {
          pivotTarget?.setTranslation(20, 0, 0)
        })
        animator?.startAnimation()
      }
    }
    addSpring('spring02Move', 0.2)
    addSpring('spring05Move', 0.5)
    addSpring('spring08Move', 0.8)
    addSpring('spring1Move', 1)
    actions.stopPivotTarget = () => {
      animator?.stopAnimation(true)
    }
    actions.resetPivotTarget = () => {
      pivotTarget?.setTranslation(0, 0, 0)
      pivotTarget?.setRotation(0)
      pivotTarget?.setScale(1, 1, 1)
    }
    return () => {
      pivotTarget = null
    }
  }, [])
  return (
    <View
      ref={ref}
      layout={{ position: 'absolute', left: 300, top: 200, width: 100, height: 44 }}
      style={{ background: '#ff00ff' }}
    />
  )
}

/** A short tappable view, for checking its frame and taps near its edges inside a tab. */
function TapTarget() {
  const ref = useRef<ViewRef | null>(null)
  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      tapTargetTaps++
    }
    return [tap]
  }, [])
  useEffect(() => {
    tapTarget = ref.current
    addTurnActions('TapTarget', tapTarget)
    // Down and counterclockwise keeps the points the check clicks inside the parent and clear of the view below.
    actions.transformTapTarget = () => {
      tapTarget?.setTranslation(0, 12, 0)
      tapTarget?.setRotation(-3)
    }
    actions.moveTapTargetDown = () => {
      tapTarget?.setTranslation(0, 12, 0)
    }
    actions.turnTapTarget = () => {
      tapTarget?.setRotation(90)
    }
    // Long enough to be still running when the check looks at it and stops it.
    let animator: Animator | undefined
    actions.animateTapTargetDown = () => {
      tapTarget?.setTranslation(0, 4, 0)
      animator = tapTarget?.animate(20, AnimationCurve.Linear, () => {
        tapTarget?.setTranslation(0, 12, 0)
      })
      animator?.startAnimation()
    }
    actions.springTapTargetDown = () => {
      tapTarget?.setTranslation(0, 4, 0)
      animator = tapTarget?.animateSpring(20, 1, () => {
        tapTarget?.setTranslation(0, 12, 0)
      })
      animator?.startAnimation()
    }
    actions.stopTapTarget = () => {
      animator?.stopAnimation(true)
    }
    actions.resetTapTarget = () => {
      tapTarget?.setTranslation(0, 0, 0)
      tapTarget?.setRotation(0)
    }
    return () => {
      tapTarget = null
    }
  }, [])
  return (
    <View ref={ref} layout={{ height: 44, justifyContent: 'center' }} gestureRecognizers={gestures}>
      <Text fontSize={14}>NavFix Tap Target</Text>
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
    actions.showThirdTab = () => tabs?.jumpTo('Third')
  }, [navigation])
  return (
    <View layout={{ flex: 1 }}>
      <TapTarget />
      <Screen label="NavFix First Home" />
      <ScrollTarget />
      <PivotTarget />
    </View>
  )
}

/** A screen with a text field, for checking that Escape while typing stays in the field. */
function FieldScreen({ label }: { label: string }) {
  return (
    <View layout={{ flex: 1, padding: 16, gap: 8 }}>
      <Text fontSize={14}>{label}</Text>
      <TextInput placeholder={`${label} field`} layout={{ height: 28 }} />
    </View>
  )
}

function FirstDetail() {
  const controller = useRootContext()
  useEffect(() => {
    let modal: ViewController | undefined
    actions.firstPresentModal = () => {
      modal = new ViewController()
      controller.present(modal, false, () => {})
    }
    actions.firstDismissModal = () => {
      controller.dismiss(false, () => {})
    }
    // Presents the modal again while its dismissal still fades out.
    actions.firstRepresentDuringFade = () => {
      if (modal === undefined) return
      const target = modal
      controller.dismiss(true, () => {})
      controller.present(target, false, () => {})
    }
  }, [controller])
  return <FieldScreen label="NavFix First Detail" />
}

function FirstSheet() {
  useKeyCounter('firstSheet', 'u')
  return <FieldScreen label="NavFix First Sheet" />
}

function SecondHome({ navigation }: { navigation: StackNavigationProp<SecondParams, 'SecondHome'> }) {
  useKeyCounter('secondHomeEscape', 'UIKeyInputEscape')
  useEffect(() => {
    stacks.second = navigation
    actions.secondPush = () => navigation.push('SecondDetail')
    actions.secondPopToTop = () => navigation.popToTop()
  }, [navigation])
  return (
    <View layout={{ flex: 1 }}>
      <Screen label="NavFix Second Home" />
      <CountedImage />
    </View>
  )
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

/** A one-screen stack wrapping a split; the split's toolbar must win. */
function ThirdTab() {
  return (
    <ThirdStack.Navigator initialRouteName="ThirdHome">
      <ThirdStack.Screen name="ThirdHome" component={ThirdHome} options={{ title: 'Third Home' }} />
    </ThirdStack.Navigator>
  )
}

function ThirdHome() {
  return (
    <Split.Navigator initialRouteName="SplitDetail" placeholder={<Screen label="NavFix Split Placeholder" />}>
      <Split.Screen name="SplitSidebar" options={{ title: 'NavFix Split Sidebar' }}>
        {() => <Screen label="NavFix Split Sidebar" />}
      </Split.Screen>
      <Split.Screen name="SplitDetail" options={{ title: 'NavFix Split Detail' }}>
        {() => <Screen label="NavFix Split Detail" />}
      </Split.Screen>
    </Split.Navigator>
  )
}

/** Tabs, each with its own stack: a stack nested in the second one and a split inside the third one. */
export function NavigationFixesFixture() {
  // The fixture's parent listens for the same key as the nested screen; the nested screen must win.
  useKeyCounter('fixtureRoot', 'j')
  const [isColored, setIsColored] = useState(false)
  useEffect(() => {
    actions.colorTabBar = () => setIsColored(true)
    actions.resetTabBar = () => setIsColored(false)
  }, [])
  return (
    <View layout={{ flex: 1 }}>
      <NavigationContainer>
        <Tabs.Navigator
          initialRouteName="First"
          screenOptions={isColored ? { tabBarActiveIndicatorColor: '#ff0000', tabBarBackgroundColor: '#eeeeff' } : {}}
          screenListeners={({ route }) => ({
            tabPress: () => {
              tabPresses.push(route.name)
            },
          })}
        >
          <Tabs.Screen name="First" component={FirstTab} options={{ title: 'NavFix First', lazy: false }} />
          <Tabs.Screen name="Second" component={SecondTab} options={{ title: 'NavFix Second', lazy: false }} />
          <Tabs.Screen name="Third" component={ThirdTab} options={{ title: 'NavFix Third', lazy: false }} />
        </Tabs.Navigator>
      </NavigationContainer>
    </View>
  )
}
