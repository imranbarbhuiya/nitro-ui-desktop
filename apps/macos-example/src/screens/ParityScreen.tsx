import { useEffect, useRef } from 'react'
import {
  createStackNavigator,
  NavigationContainer,
  SharedElement,
  type StackNavigationProp,
} from 'nitro-ui-navigation'
import {
  AnimationCurve,
  Image,
  Text,
  View,
  type Animator,
  type ViewDefinitionMap,
} from 'nitro-ui-renderer'
import { Button } from 'nitro-ui-desktop'
import landscape from '../assets/landscape.png'
import { registerParityScreenActions } from '../checks/parityChecks'
import { useExampleTheme } from '../theme'

type ParityStackParamList = {
  ParityHome: undefined
  ParityDetail: undefined
  ParityHiddenHeader: undefined
  ParitySheet: undefined
}

const Stack = createStackNavigator<ParityStackParamList>()

function ParityHomeScreen({
  navigation,
}: {
  navigation: StackNavigationProp<ParityStackParamList, 'ParityHome'>
}) {
  const theme = useExampleTheme()
  const gradientRef = useRef<ViewDefinitionMap['View']['view'] | null>(null)
  const shadowRef = useRef<ViewDefinitionMap['View']['view'] | null>(null)
  const imageRef = useRef<ViewDefinitionMap['Image']['view'] | null>(null)
  const activeAnimatorsRef = useRef<Animator[]>([])

  useEffect(() => {
    const stopAll = () => {
      for (const anim of activeAnimatorsRef.current) {
        try {
          anim.stopAnimation(false)
        } catch {
          // Ignore already-stopped animators
        }
      }
      activeAnimatorsRef.current = []
    }

    const unregister = registerParityScreenActions({
      pushDetail: () => {
        navigation.push('ParityDetail')
      },
      pushHiddenHeader: () => {
        navigation.push('ParityHiddenHeader')
      },
      openSheet: () => {
        navigation.push('ParitySheet')
      },
      goBack: () => {
        if (navigation.canGoBack()) {
          navigation.goBack()
        }
      },
      startAnimatedPropsTest: () => {
        stopAll()
        const gradientView = gradientRef.current
        const shadowView = shadowRef.current
        const imgView = imageRef.current
        if (gradientView === null || shadowView === null || imgView === null) {
          return 'error:missing parity animation refs'
        }
        const a1 = gradientView.animate(0.6, AnimationCurve.Linear, () => {
          gradientView.cornerRadius = 24
          gradientView.setBackgroundGradient({
            colors: [0x00ff00ff, 0xffff00ff],
            locations: [0, 1],
            start: { x: 0, y: 1 },
            end: { x: 1, y: 0 },
          })
        })
        const a2 = shadowView.animate(0.6, AnimationCurve.Linear, () => {
          shadowView.cornerRadius = 20
          shadowView.setBoxShadows([
            {
              offsetX: 4,
              offsetY: 12,
              blurRadius: 24,
              spreadDistance: 0,
              color: 0xff0000cc,
              inset: false,
            },
          ])
        })
        const a3 = imgView.animate(0.6, AnimationCurve.Linear, () => {
          imgView.cornerRadius = 24
          imgView.setTintColor(0x0000ffff)
          imgView.setDropShadows([
            {
              offsetX: 6,
              offsetY: 10,
              standardDeviation: 12,
              color: 0x0000ffcc,
            },
          ])
        })
        activeAnimatorsRef.current = [a1, a2, a3]
        a1.startAnimation()
        a2.startAnimation()
        a3.startAnimation()
        return 'ok'
      },
      stopAnimatedPropsTest: () => {
        stopAll()
        return 'ok'
      },
    })

    return () => {
      stopAll()
      unregister()
    }
  }, [navigation])

  return (
    <View style={{ background: theme.surfaceSubtle }} layout={{ flex: 1, padding: 16, gap: 12 }}>
      <Text fontSize={18} fontWeight="bold" color={theme.textStrong}>
        Parity Home Screen
      </Text>
      <SharedElement id="hero-badge">
        <View
          style={{ background: '#2563eb', cornerRadius: 12 }}
          layout={{ width: 100, height: 56, justifyContent: 'center', alignItems: 'center' }}
        >
          <Text fontSize={13} fontWeight="semibold" color="#ffffff">
            Hero Badge
          </Text>
        </View>
      </SharedElement>
      <View layout={{ flexDirection: 'row', gap: 8 }}>
        <Button
          title="Push Detail (Shared Element)"
          onPress={() => {
            navigation.push('ParityDetail')
          }}
        />
        <Button
          title="Open Detent Sheet"
          onPress={() => {
            navigation.push('ParitySheet')
          }}
        />
        <Button
          title="Hidden Header"
          onPress={() => {
            navigation.push('ParityHiddenHeader')
          }}
        />
      </View>
      <View layout={{ flexDirection: 'row', gap: 16, paddingTop: 8 }}>
        <View
          ref={gradientRef}
          style={{
            background: {
              type: 'linear-gradient',
              colors: ['#ff0000', '#0000ff'],
              start: { x: 0, y: 0 },
              end: { x: 1, y: 1 },
            },
            cornerRadius: 6,
          }}
          layout={{ width: 110, height: 72 }}
        />
        <View
          ref={shadowRef}
          style={{
            background: '#ffffff',
            cornerRadius: 8,
            boxShadow: [
              { offsetX: 0, offsetY: 2, blurRadius: 4, spreadDistance: 0, color: '#00000066' },
            ],
          }}
          layout={{ width: 110, height: 72 }}
        />
        <Image
          ref={imageRef}
          image={landscape}
          resizeMode="cover"
          style={{
            tintColor: '#ff0000',
            cornerRadius: 4,
            filter: [
              { dropShadow: { offsetX: 0, offsetY: 2, standardDeviation: 2, color: '#00000080' } },
            ],
          }}
          layout={{ width: 110, height: 72 }}
        />
      </View>
    </View>
  )
}

function ParityDetailScreen({
  navigation,
}: {
  navigation: StackNavigationProp<ParityStackParamList, 'ParityDetail'>
}) {
  const { isDark } = useExampleTheme()
  return (
    <View style={{ background: isDark ? '#052e16' : '#f0fdf4' }} layout={{ flex: 1, padding: 20, gap: 16 }}>
      <Text fontSize={18} fontWeight="bold" color={isDark ? '#bbf7d0' : '#14532d'}>
        Parity Detail Screen
      </Text>
      <SharedElement id="hero-badge">
        <View
          style={{ background: '#16a34a', cornerRadius: 16 }}
          layout={{ width: 240, height: 120, justifyContent: 'center', alignItems: 'center' }}
        >
          <Text fontSize={16} fontWeight="bold" color="#ffffff">
            Hero Badge Expanded
          </Text>
        </View>
      </SharedElement>
      <Button
        title="Back"
        onPress={() => {
          navigation.goBack()
        }}
      />
    </View>
  )
}

function ParityHiddenHeaderScreen({
  navigation,
}: {
  navigation: StackNavigationProp<ParityStackParamList, 'ParityHiddenHeader'>
}) {
  const { isDark } = useExampleTheme()
  return (
    <View style={{ background: isDark ? '#450a0a' : '#fef2f2' }} layout={{ flex: 1, padding: 20, gap: 12 }}>
      <Text fontSize={18} fontWeight="bold" color={isDark ? '#fecaca' : '#7f1d1d'}>
        Parity Hidden Header Screen
      </Text>
      <Button
        title="Back"
        onPress={() => {
          navigation.goBack()
        }}
      />
    </View>
  )
}

function ParitySheetScreen({
  navigation,
}: {
  navigation: StackNavigationProp<ParityStackParamList, 'ParitySheet'>
}) {
  const theme = useExampleTheme()
  return (
    <View style={{ background: theme.surface }} layout={{ flex: 1, padding: 18, gap: 12 }}>
      <Text fontSize={16} fontWeight="bold" color={theme.textStrong}>
        Parity Modal Sheet
      </Text>
      <Text fontSize={12} color={theme.textMuted}>
        Detents [0.45, 0.85], grabber visible, cornerRadius 18
      </Text>
      <Button
        title="Dismiss Sheet"
        onPress={() => {
          navigation.goBack()
        }}
      />
    </View>
  )
}

export function ParityScreen() {
  return (
    <View layout={{ flex: 1 }}>
      <NavigationContainer>
        <Stack.Navigator initialRouteName="ParityHome">
          <Stack.Screen
            name="ParityHome"
            component={ParityHomeScreen}
            options={{ title: 'Parity Home' }}
          />
          <Stack.Screen
            name="ParityDetail"
            component={ParityDetailScreen}
            options={{
              title: 'Parity Detail',
              sharedElementId: 'hero-badge',
              headerTintColor: '#dc2626',
            }}
          />
          <Stack.Screen
            name="ParityHiddenHeader"
            component={ParityHiddenHeaderScreen}
            options={{
              title: 'Hidden Header',
              headerShown: false,
            }}
          />
          <Stack.Screen
            name="ParitySheet"
            component={ParitySheetScreen}
            options={{
              title: 'Parity Sheet',
              presentation: 'modal',
              sheetAllowedDetents: [0.45, 0.85],
              sheetInitialDetentIndex: 0,
              sheetGrabberVisible: true,
              sheetCornerRadius: 18,
            }}
          />
        </Stack.Navigator>
      </NavigationContainer>
    </View>
  )
}
