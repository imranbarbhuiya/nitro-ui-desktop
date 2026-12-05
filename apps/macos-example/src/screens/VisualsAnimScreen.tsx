import { useMemo, useRef, useState } from 'react'
import {
  AnimationCurve,
  MaskedView,
  TapGestureRecognizer,
  Text,
  View,
  type Animator,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useExampleTheme } from '../theme'

export function VisualsAnimScreen() {
  const theme = useExampleTheme()
  const animBoxRef = useRef<ViewRef | null>(null)
  const activeAnimatorRef = useRef<Animator | null>(null)
  const [animState, setAnimState] = useState('idle')

  const startCurveTap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      const box = animBoxRef.current
      if (box === null) return
      activeAnimatorRef.current?.stopAnimation(false)
      const animator = box.animate(0.6, AnimationCurve.EaseInOut, () => {
        box.setTranslation(160, 0, 0)
        box.opacity = 0.5
      })
      activeAnimatorRef.current = animator
      animator.startAnimation()
      setAnimState('running-curve')
    }
    return [gesture]
  }, [])

  const startSpringTap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      const box = animBoxRef.current
      if (box === null) return
      activeAnimatorRef.current?.stopAnimation(true)
      const animator = box.animateSpring(0.5, 0.55, () => {
        box.setTranslation(0, 0, 0)
        box.opacity = 1
      })
      activeAnimatorRef.current = animator
      animator.startAnimation()
      setAnimState('running-spring')
    }
    return [gesture]
  }, [])

  const interruptTap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      activeAnimatorRef.current?.stopAnimation(true)
      activeAnimatorRef.current = null
      setAnimState('interrupted')
    }
    return [gesture]
  }, [])

  return (
    <View layout={{ flex: 1, padding: 20, gap: 14 }}>
      <View
        style={{ background: theme.surface, cornerRadius: 12, borderColor: theme.border }}
        layout={{ padding: 14, gap: 12, borderWidth: 1 }}
      >
        <Text fontSize={16} fontWeight="bold" color={theme.textStrong}>
          Box Shadows (Outset, Spread, Inset & Multi-Shadow)
        </Text>
        <View layout={{ flexDirection: 'row', gap: 24, paddingVertical: 8, paddingHorizontal: 10 }}>
          <View
            style={{
              background: theme.surface,
              cornerRadius: 14,
              boxShadow: [{ offsetX: 0, offsetY: 8, blurRadius: 16, spreadDistance: 0, color: '#1e3a8a44' }],
            }}
            layout={{ width: 120, height: 64, justifyContent: 'center', alignItems: 'center' }}
          >
            <Text fontSize={12} fontWeight="semibold" color={theme.text}>
              Outset Soft
            </Text>
          </View>
          <View
            style={{
              background: '#eff6ff',
              cornerRadius: 14,
              boxShadow: [
                { offsetX: 0, offsetY: 4, blurRadius: 10, spreadDistance: 3, color: '#2563eb44' },
                { offsetX: 0, offsetY: 1, blurRadius: 3, spreadDistance: 0, color: '#00000033' },
              ],
            }}
            layout={{ width: 120, height: 64, justifyContent: 'center', alignItems: 'center' }}
          >
            <Text fontSize={12} fontWeight="semibold" color="#1e40af">
              Multi + Spread
            </Text>
          </View>
          <View
            style={{
              background: theme.surfaceSubtle,
              cornerRadius: 14,
              borderColor: theme.border,
              boxShadow: [{ offsetX: 0, offsetY: 3, blurRadius: 8, spreadDistance: 0, color: '#0f172a55', inset: true }],
            }}
            layout={{ width: 120, height: 64, justifyContent: 'center', alignItems: 'center', borderWidth: 1 }}
          >
            <Text fontSize={12} fontWeight="semibold" color={theme.textSecondary}>
              Inset Shadow
            </Text>
          </View>
          <View
            style={{
              background: theme.isDark ? '#1e293b99' : '#ffffff99',
              cornerRadius: 14,
              borderColor: '#94a3b8',
              boxShadow: [{ offsetX: 0, offsetY: 6, blurRadius: 12, spreadDistance: 2, color: '#0f172a44' }],
            }}
            layout={{ width: 132, height: 64, justifyContent: 'center', alignItems: 'center', borderWidth: 1 }}
          >
            <Text fontSize={12} fontWeight="semibold" color={theme.text}>
              Translucent
            </Text>
          </View>
        </View>
      </View>

      <View
        style={{ background: theme.surface, cornerRadius: 12, borderColor: theme.border }}
        layout={{ padding: 14, gap: 10, borderWidth: 1 }}
      >
        <Text fontSize={16} fontWeight="bold" color={theme.textStrong}>
          MaskedView (Shape Mask & Text Mask over Linear Gradient)
        </Text>
        <View layout={{ flexDirection: 'row', gap: 20, alignItems: 'center' }}>
          <MaskedView
            layout={{ width: 140, height: 54 }}
            maskElement={
              <View style={{ background: '#000000', cornerRadius: 27 }} layout={{ flex: 1 }} />
            }
          >
            <View
              style={{
                background: {
                  type: 'linear-gradient',
                  colors: ['#2563eb', '#9333ea', '#ec4899'],
                  start: { x: 0, y: 0.5 },
                  end: { x: 1, y: 0.5 },
                },
              }}
              layout={{ flex: 1 }}
            />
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
            <View
              style={{
                background: {
                  type: 'linear-gradient',
                  colors: ['#0ea5e9', '#6366f1', '#f43f5e'],
                  start: { x: 0, y: 0 },
                  end: { x: 1, y: 1 },
                },
              }}
              layout={{ flex: 1 }}
            />
          </MaskedView>
        </View>
      </View>

      <View
        style={{ background: theme.surface, cornerRadius: 12, borderColor: theme.border }}
        layout={{ padding: 14, gap: 10, borderWidth: 1 }}
      >
        <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text fontSize={15} fontWeight="bold" color={theme.textStrong}>
            {`Animator (${animState})`}
          </Text>
          <View layout={{ flexDirection: 'row', gap: 8 }}>
            <View
              style={{ background: '#2563eb', cornerRadius: 6 }}
              layout={{ paddingVertical: 6, paddingHorizontal: 10 }}
              gestureRecognizers={startCurveTap}
            >
              <Text fontSize={12} fontWeight="semibold" color="#ffffff">
                Animate Curve
              </Text>
            </View>
            <View
              style={{ background: '#7c3aed', cornerRadius: 6 }}
              layout={{ paddingVertical: 6, paddingHorizontal: 10 }}
              gestureRecognizers={startSpringTap}
            >
              <Text fontSize={12} fontWeight="semibold" color="#ffffff">
                Animate Spring
              </Text>
            </View>
            <View
              style={{ background: '#dc2626', cornerRadius: 6 }}
              layout={{ paddingVertical: 6, paddingHorizontal: 10 }}
              gestureRecognizers={interruptTap}
            >
              <Text fontSize={12} fontWeight="semibold" color="#ffffff">
                Interrupt
              </Text>
            </View>
          </View>
        </View>
        <View layout={{ height: 48, justifyContent: 'center' }}>
          <View
            ref={animBoxRef}
            style={{ background: '#2563eb', cornerRadius: 10 }}
            layout={{ width: 64, height: 40, justifyContent: 'center', alignItems: 'center' }}
          >
            <Text fontSize={11} fontWeight="semibold" color="#ffffff">
              Box
            </Text>
          </View>
        </View>
      </View>
    </View>
  )
}
