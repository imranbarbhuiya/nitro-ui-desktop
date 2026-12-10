import { useEffect, useMemo, useRef, useState } from 'react'
import {
  isLiquidGlassSupported,
  LiquidGlassContainerView,
  LiquidGlassView,
  type LiquidGlassColorScheme,
  type LiquidGlassEffect,
} from 'nitro-ui-glass'
import { TapGestureRecognizer, Text, View, type ViewSpec } from 'nitro-ui-renderer'
import { useExampleTheme } from '../theme'

export interface GlassBridgeApi {
  isSupported: () => boolean
  setEffect: (effect: LiquidGlassEffect) => void
  setInteractive: (interactive: boolean) => void
  setTint: (tint: string | undefined) => void
  setColorScheme: (scheme: LiquidGlassColorScheme) => void
  setSpacing: (spacing: number) => void
  setCornerRadius: (radius: number) => void
  setAnimated: (animated: boolean, durationMs?: number) => void
  getChildTaps: () => number
  /** Sets the Glass Orb's scale on both axes. */
  setOrbScale: (scale: number) => void
  setOrbOpacity: (opacity: number) => void
  /** The Glass Orb's horizontal scale as its view reports it, or -1 before it mounts. */
  getOrbScale: () => number
}

declare global {
  var __nitroGlassBridge: GlassBridgeApi | undefined
}

export function GlassScreen() {
  const theme = useExampleTheme()
  const [effect, setEffect] = useState<LiquidGlassEffect>('regular')
  const [interactive, setInteractive] = useState(true)
  const [tint, setTint] = useState<string | undefined>('#3b82f644')
  const [colorScheme, setColorScheme] = useState<LiquidGlassColorScheme>('system')
  const [spacing, setSpacing] = useState(28)
  const [cornerRadius, setCornerRadius] = useState(22)
  const [animation, setAnimation] = useState<{ animated: boolean; durationMs?: number }>({ animated: false })
  const [childTaps, setChildTaps] = useState(0)
  const orbRef = useRef<ViewSpec | null>(null)

  useEffect(() => {
    globalThis.__nitroGlassBridge = {
      isSupported: () => isLiquidGlassSupported,
      setEffect: (next) => {
        setEffect(next)
      },
      setInteractive: (next) => {
        setInteractive(next)
      },
      setTint: (next) => {
        setTint(next)
      },
      setColorScheme: (next) => {
        setColorScheme(next)
      },
      setSpacing: (next) => {
        setSpacing(next)
      },
      setCornerRadius: (next) => {
        setCornerRadius(next)
      },
      setAnimated: (next, durationMs) => {
        setAnimation({ animated: next, durationMs })
      },
      getChildTaps: () => childTaps,
      setOrbScale: (scale) => {
        orbRef.current?.setScale(scale, scale, 1)
      },
      setOrbOpacity: (opacity) => {
        if (orbRef.current !== null) orbRef.current.opacity = opacity
      },
      getOrbScale: () => orbRef.current?.scale.x ?? -1,
    }
    return () => {
      globalThis.__nitroGlassBridge = undefined
    }
  }, [childTaps])

  const [gap, setGap] = useState(16)

  const spacingGesture = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      setSpacing((value) => (value === 0 ? 28 : value === 28 ? 80 : 0))
    }
    return [tap]
  }, [])

  const gapGesture = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      setGap((value) => (value === 16 ? 4 : value === 4 ? 48 : 16))
    }
    return [tap]
  }, [])

  const childTapGesture = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      setChildTaps((count) => count + 1)
    }
    return [tap]
  }, [])

  return (
    <View layout={{ flex: 1, padding: 16, gap: 12 }}>
      <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text fontSize={16} fontWeight="bold" color={theme.textStrong}>
          macOS Liquid Glass (NSGlassEffectView)
        </Text>
        <Text fontSize={12} color={theme.textSecondary}>
          {`Supported: ${String(isLiquidGlassSupported)} | Child Taps: ${childTaps}`}
        </Text>
      </View>

      <View layout={{ flexDirection: 'row', gap: 8 }}>
        <View
          style={{ background: '#4f46e5', cornerRadius: 8 }}
          layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
          gestureRecognizers={spacingGesture}
        >
          <Text fontSize={12} fontWeight="semibold" color="#ffffff">
            {`Container Spacing: ${spacing}`}
          </Text>
        </View>
        <View
          style={{ background: '#0891b2', cornerRadius: 8 }}
          layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
          gestureRecognizers={gapGesture}
        >
          <Text fontSize={12} fontWeight="semibold" color="#ffffff">
            {`Gap: ${gap}`}
          </Text>
        </View>
      </View>

      <View
        style={{
          background: {
            type: 'linear-gradient',
            colors: ['#2563eb', '#9333ea', '#ec4899', '#f59e0b'],
            start: { x: 0, y: 0 },
            end: { x: 1, y: 1 },
          },
          cornerRadius: 16,
        }}
        layout={{ flex: 1, padding: 24, justifyContent: 'center', alignItems: 'center' }}
      >
        <LiquidGlassContainerView
          spacing={spacing}
          layout={{ flexDirection: 'row', gap, alignItems: 'center', justifyContent: 'center' }}
        >
          <LiquidGlassView
            effect={effect}
            interactive={interactive}
            tintColor={tint}
            colorScheme={colorScheme}
            animated={animation.animated}
            animationDuration={animation.durationMs}
            style={{
              cornerRadius: cornerRadius,
              background: isLiquidGlassSupported ? undefined : '#ffffffcc',
            }}
            layout={{ width: 220, padding: 18, gap: 10 }}
          >
            <Text fontSize={15} fontWeight="bold" color="#ffffff">
              Primary Glass Card
            </Text>
            <Text fontSize={12} color="#f8fafc">
              {`Effect: ${effect} | Scheme: ${colorScheme}`}
            </Text>
            <View
              style={{ background: '#ffffff33', cornerRadius: 10 }}
              layout={{ paddingVertical: 8, paddingHorizontal: 12, alignItems: 'center' }}
              gestureRecognizers={childTapGesture}
            >
              <Text fontSize={13} fontWeight="semibold" color="#ffffff">
                Glass Child Button
              </Text>
            </View>
          </LiquidGlassView>

          <LiquidGlassView
            ref={(view) => {
              orbRef.current = view
            }}
            effect="regular"
            interactive={true}
            colorScheme={colorScheme}
            animated={false}
            style={{
              cornerRadius: 32,
              background: isLiquidGlassSupported ? undefined : '#0f172acc',
            }}
            layout={{ width: 150, height: 110, justifyContent: 'center', alignItems: 'center', padding: 14 }}
          >
            <Text fontSize={13} fontWeight="semibold" color="#ffffff">
              Glass Orb
            </Text>
          </LiquidGlassView>
        </LiquidGlassContainerView>
      </View>
    </View>
  )
}
