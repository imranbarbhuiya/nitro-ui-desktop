import { useEffect, useMemo, useRef, useState } from 'react'
import {
  isLiquidGlassSupported,
  LiquidGlassContainerView,
  LiquidGlassView,
  type LiquidGlassColorScheme,
  type LiquidGlassEffect,
} from 'nitro-ui-glass'
import {
  GestureRecognizerState,
  PanGestureRecognizer,
  TapGestureRecognizer,
  Text,
  View,
  type ViewRef,
} from 'nitro-ui-renderer'
import { Card, DemoButton, SectionHeading } from '../components/DemoPrimitives'
import type { DemoTheme } from '../theme'

interface TintOption {
  id: string
  label: string
  value: string | undefined
}

const tintOptions: readonly TintOption[] = [
  { id: 'none', label: 'No Tint', value: undefined },
  { id: 'ocean', label: 'Ocean', value: '#2563eb48' },
  { id: 'rose', label: 'Rose', value: '#ec489948' },
  { id: 'emerald', label: 'Emerald', value: '#10b98148' },
  { id: 'amber', label: 'Amber', value: '#f59e0b48' },
]

export function LiquidGlassScreen({
  theme,
  reducedMotion,
}: {
  theme: DemoTheme
  reducedMotion: boolean
}) {
  const [effect, setEffect] = useState<LiquidGlassEffect>('regular')
  const [tintId, setTintId] = useState<string>('ocean')
  const [colorScheme, setColorScheme] = useState<LiquidGlassColorScheme>('system')
  const [spacing, setSpacing] = useState<number>(48)
  const [interactive, setInteractive] = useState<boolean>(true)
  const [pulseCount, setPulseCount] = useState<number>(0)

  // Draggable lens coordinates inside the showcase stage.
  const stageRef = useRef<ViewRef | null>(null)
  const [lensPos, setLensPos] = useState<{ x: number; y: number }>({ x: 96, y: 112 })
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 96, y: 112 })
  const lensPosRef = useRef<{ x: number; y: number }>({ x: 96, y: 112 })
  lensPosRef.current = lensPos

  // Animated moving background phase (paused automatically when reduced motion is enabled).
  const [phase, setPhase] = useState<number>(0)
  useEffect(() => {
    if (reducedMotion) {
      return
    }
    let rafId = 0
    let active = true
    const start = performance.now()
    const tick = () => {
      if (!active) {
        return
      }
      const elapsed = (performance.now() - start) / 1000
      setPhase(elapsed)
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => {
      active = false
      cancelAnimationFrame(rafId)
    }
  }, [reducedMotion])

  const dragGestures = useMemo(() => {
    const pan = new PanGestureRecognizer()
    pan.onPan = (recognizer, view) => {
      const parent = stageRef.current ?? view
      const tr = recognizer.translation(parent)
      if (recognizer.state === GestureRecognizerState.Began) {
        dragStartRef.current = { x: lensPosRef.current.x, y: lensPosRef.current.y }
      }
      const nextX = Math.max(24, Math.min(460, dragStartRef.current.x + tr.x))
      const nextY = Math.max(24, Math.min(220, dragStartRef.current.y + tr.y))
      setLensPos({ x: nextX, y: nextY })
    }
    return [pan]
  }, [])

  const pulseTap = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      setPulseCount((value) => value + 1)
    }
    return [tap]
  }, [])

  const resetLensTap = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      setLensPos({ x: 96, y: 112 })
    }
    return [tap]
  }, [])

  let activeTint: string | undefined
  for (const option of tintOptions) {
    if (option.id === tintId) {
      activeTint = option.value
    }
  }

  // Compute orb drift positions for the lively drawn backdrop behind the glass.
  const orb1X = Math.round(90 + Math.sin(phase * 0.7) * 58)
  const orb1Y = Math.round(52 + Math.cos(phase * 0.55) * 34)
  const orb2X = Math.round(360 + Math.cos(phase * 0.6) * 68)
  const orb2Y = Math.round(135 + Math.sin(phase * 0.8) * 42)
  const orb3X = Math.round(230 + Math.sin(phase * 0.9 + 1.4) * 76)
  const orb3Y = Math.round(220 + Math.cos(phase * 0.65) * 28)

  // Adaptive legible foreground inside glass surfaces.
  let glassTextPrimary = theme.isDark ? '#f8fafc' : '#0f172a'
  let glassTextSecondary = theme.isDark ? '#e2e8f0' : '#334155'
  if (colorScheme === 'dark' || effect === 'clear') {
    glassTextPrimary = '#ffffff'
    glassTextSecondary = '#e2e8f0'
  } else if (colorScheme === 'light') {
    glassTextPrimary = '#0f172a'
    glassTextSecondary = '#334155'
  }

  return (
    <View layout={{ flex: 1, padding: 24, gap: 16 }}>
      <SectionHeading
        title="Liquid Glass"
        subtitle={
          isLiquidGlassSupported
            ? 'Live NSGlassEffectView & NSGlassEffectContainerView with draggable merging shapes and macOS 27 interactive glass.'
            : 'Liquid Glass is unavailable on this macOS version; rendering graceful plain-view fallback.'
        }
        theme={theme}
      />

      <View
        ref={stageRef}
        style={{
          background: {
            type: 'linear-gradient',
            colors: ['#1d4ed8', '#7c3aed', '#db2777', '#ea580c'],
            start: { x: 0, y: 0 },
            end: { x: 1, y: 1 },
          },
          cornerRadius: 16,
          borderColor: theme.cardBorder,
        }}
        layout={{ flex: 1, minHeight: 310, overflow: 'hidden', borderWidth: 1 }}
      >
        {/* Colourful moving backdrop drawn by us so glass refraction and merging stand out */}
        <View
          style={{
            background: '#38bdf8cc',
            cornerRadius: 90,
          }}
          layout={{
            position: 'absolute',
            left: orb1X,
            top: orb1Y,
            width: 180,
            height: 180,
          }}
        />
        <View
          style={{
            background: '#f472b6cc',
            cornerRadius: 100,
          }}
          layout={{
            position: 'absolute',
            left: orb2X,
            top: orb2Y,
            width: 200,
            height: 200,
          }}
        />
        <View
          style={{
            background: '#facc15bb',
            cornerRadius: 72,
          }}
          layout={{
            position: 'absolute',
            left: orb3X,
            top: orb3Y,
            width: 144,
            height: 144,
          }}
        />
        <View
          style={{
            background: '#ffffff1e',
            cornerRadius: 12,
          }}
          layout={{
            position: 'absolute',
            left: 22,
            top: 18,
            paddingVertical: 5,
            paddingHorizontal: 10,
          }}
        >
          <Text fontSize={11} fontWeight="semibold" color="#ffffff">
            {reducedMotion
              ? 'Backdrop motion paused (Reduced Motion enabled)'
              : 'Drag "Drag Lens" near "Target Lens" to watch glass surfaces merge'}
          </Text>
        </View>

        <LiquidGlassContainerView
          spacing={spacing}
          layout={{ flex: 1 }}
        >
          {/* Draggable primary glass shape */}
          <LiquidGlassView
            effect={effect}
            interactive={interactive}
            tintColor={activeTint}
            colorScheme={colorScheme}
            animated={!reducedMotion}
            style={{
              cornerRadius: 68,
              background: isLiquidGlassSupported ? undefined : '#ffffffcc',
            }}
            layout={{
              position: 'absolute',
              left: lensPos.x,
              top: lensPos.y,
              width: 136,
              height: 136,
              justifyContent: 'center',
              alignItems: 'center',
              padding: 12,
              gap: 4,
            }}
            gestureRecognizers={dragGestures}
          >
            <Text fontSize={14} fontWeight="bold" color={glassTextPrimary}>
              Drag Lens
            </Text>
            <Text fontSize={11} color={glassTextSecondary}>
              {`${Math.round(lensPos.x)}, ${Math.round(lensPos.y)}`}
            </Text>
          </LiquidGlassView>

          {/* Stationary target glass shape for proximity merging */}
          <LiquidGlassView
            effect={effect}
            interactive={interactive}
            tintColor={activeTint}
            colorScheme={colorScheme}
            animated={!reducedMotion}
            style={{
              cornerRadius: 68,
              background: isLiquidGlassSupported ? undefined : '#ffffffcc',
            }}
            layout={{
              position: 'absolute',
              left: 312,
              top: 112,
              width: 136,
              height: 136,
              justifyContent: 'center',
              alignItems: 'center',
              padding: 12,
              gap: 4,
            }}
          >
            <Text fontSize={14} fontWeight="bold" color={glassTextPrimary}>
              Target Lens
            </Text>
            <Text fontSize={11} color={glassTextSecondary}>
              {`Merge ${spacing}pt`}
            </Text>
          </LiquidGlassView>

          {/* Interactive glass action bar at bottom of stage */}
          <View
            layout={{
              position: 'absolute',
              left: 24,
              right: 24,
              bottom: 20,
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <View layout={{ flexDirection: 'row', gap: 10 }}>
              <LiquidGlassView
                effect={effect}
                interactive={interactive}
                tintColor={activeTint}
                colorScheme={colorScheme}
                animated={!reducedMotion}
                style={{
                  cornerRadius: 20,
                  background: isLiquidGlassSupported ? undefined : '#ffffffcc',
                }}
                layout={{ paddingVertical: 10, paddingHorizontal: 18 }}
                gestureRecognizers={pulseTap}
              >
                <Text fontSize={13} fontWeight="semibold" color={glassTextPrimary}>
                  Pulse Action
                </Text>
              </LiquidGlassView>

              <LiquidGlassView
                effect={effect}
                interactive={interactive}
                tintColor={activeTint}
                colorScheme={colorScheme}
                animated={!reducedMotion}
                style={{
                  cornerRadius: 20,
                  background: isLiquidGlassSupported ? undefined : '#ffffffcc',
                }}
                layout={{ paddingVertical: 10, paddingHorizontal: 16 }}
                gestureRecognizers={resetLensTap}
              >
                <Text fontSize={13} fontWeight="semibold" color={glassTextPrimary}>
                  Reset Lenses
                </Text>
              </LiquidGlassView>
            </View>

            <LiquidGlassView
              effect={effect}
              interactive={false}
              tintColor={activeTint}
              colorScheme={colorScheme}
              animated={!reducedMotion}
              style={{
                cornerRadius: 16,
                background: isLiquidGlassSupported ? undefined : '#ffffffcc',
              }}
              layout={{ paddingVertical: 8, paddingHorizontal: 14 }}
            >
              <Text fontSize={12} fontWeight="semibold" color={glassTextPrimary}>
                {`Pulses: ${pulseCount} | Style: ${effect}`}
              </Text>
            </LiquidGlassView>
          </View>
        </LiquidGlassContainerView>
      </View>

      <Card theme={theme} padding={14} gap={10}>
        <View layout={{ flexDirection: 'row', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text fontSize={12} fontWeight="medium" color={theme.textSecondary}>
              Style:
            </Text>
            {(['regular', 'clear', 'none'] as const).map((item) => (
              <DemoButton
                key={item}
                label={item === 'regular' ? 'Regular' : item === 'clear' ? 'Clear' : 'None'}
                compact={true}
                active={effect === item}
                theme={theme}
                onPress={() => {
                  setEffect(item)
                }}
              />
            ))}
          </View>

          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text fontSize={12} fontWeight="medium" color={theme.textSecondary}>
              Tint:
            </Text>
            {tintOptions.map((option) => (
              <DemoButton
                key={option.id}
                label={option.label}
                compact={true}
                active={tintId === option.id}
                theme={theme}
                onPress={() => {
                  setTintId(option.id)
                }}
              />
            ))}
          </View>
        </View>

        <View layout={{ flexDirection: 'row', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text fontSize={12} fontWeight="medium" color={theme.textSecondary}>
              Glass Scheme:
            </Text>
            {(['system', 'light', 'dark'] as const).map((scheme) => (
              <DemoButton
                key={scheme}
                label={scheme === 'system' ? 'System' : scheme === 'light' ? 'Light Glass' : 'Dark Glass'}
                compact={true}
                active={colorScheme === scheme}
                theme={theme}
                onPress={() => {
                  setColorScheme(scheme)
                }}
              />
            ))}
          </View>

          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text fontSize={12} fontWeight="medium" color={theme.textSecondary}>
              Merge Spacing:
            </Text>
            {[0, 24, 48, 72].map((val) => (
              <DemoButton
                key={val}
                label={`${val}pt`}
                compact={true}
                active={spacing === val}
                theme={theme}
                onPress={() => {
                  setSpacing(val)
                }}
              />
            ))}
          </View>

          <DemoButton
            label={interactive ? 'Interactive: On' : 'Interactive: Off'}
            compact={true}
            active={interactive}
            theme={theme}
            onPress={() => {
              setInteractive((prev) => !prev)
            }}
          />
        </View>
      </Card>
    </View>
  )
}
