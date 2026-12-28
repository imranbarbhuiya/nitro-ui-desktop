import { useEffect, useMemo, useRef, useState } from 'react'
import { isMacOS } from 'nitro-ui-desktop'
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
import { Card, SectionHeading } from '../components/DemoPrimitives'
import {
  Button,
  PopUpButton,
  SegmentedControl,
  Slider,
  Switch,
  type SegmentedSegment,
  type SelectOption,
} from '../controls'
import type { DemoTheme } from '../theme'

/** `nitro-ui-glass` draws Liquid Glass on macOS and acrylic on Windows. */
export const glassScreenTitle = isMacOS() ? 'Liquid Glass' : 'Glass'

/** Glass shapes that come close merge on macOS only: Windows has no material that does. */
const canMerge = isMacOS()

interface TintOption {
  id: string
  label: string
  value: string | undefined
}

const tintOptions: readonly TintOption[] = [
  { id: 'none', label: 'No Tint', value: undefined },
  { id: 'ocean', label: 'Ocean', value: '#2563eb44' },
  { id: 'rose', label: 'Rose', value: '#ec489944' },
  { id: 'emerald', label: 'Emerald', value: '#10b98144' },
  { id: 'amber', label: 'Amber', value: '#f59e0b44' },
]

const tintSelectOptions: SelectOption[] = [
  { id: 'none', label: 'No Tint', symbolName: 'circle.slash' },
  { id: 'ocean', label: 'Ocean', symbolName: 'drop.fill' },
  { id: 'rose', label: 'Rose', symbolName: 'sparkles' },
  { id: 'emerald', label: 'Emerald', symbolName: 'leaf.fill' },
  { id: 'amber', label: 'Amber', symbolName: 'sun.max.fill' },
]

const styleSegments: SegmentedSegment[] = [
  { id: 'regular', label: 'Regular' },
  { id: 'clear', label: 'Clear' },
  { id: 'none', label: 'None' },
]

const schemeSegments: SegmentedSegment[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
]

const shapeSegments: SegmentedSegment[] = [
  { id: 'capsule', label: 'Capsule' },
  { id: 'rounded', label: 'Card' },
  { id: 'circle', label: 'Disc' },
]

const stripeColors: readonly string[] = [
  '#0ea5e9',
  '#6366f1',
  '#ec4899',
  '#f97316',
  '#eab308',
  '#10b981',
  '#06b6d4',
  '#8b5cf6',
  '#f43f5e',
  '#14b8a6',
  '#3b82f6',
  '#d946ef',
]

const refractionSpecimens: readonly string[] = [
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ  0123456789  Sphinx of black quartz, judge my vow.',
  'optical-index 1.52  ·  dispersion 0.018  ·  caustics  ·  specular highlights  ·  depth',
  'The quick brown fox jumps over the lazy dog.  12pt / 16pt / 24pt fine detail grid.',
  '00  04  08  12  16  20  24  28  32  36  40  44  48  52  56  60  64  68  72  76  80',
  'Refraction becomes clearest across crisp typography, alternating stripes, and bright gradients.',
  'Aa Bb Cc Dd Ee Ff Gg Hh Ii Jj Kk Ll Mm Nn Oo Pp Qq Rr Ss Tt Uu Vv Ww Xx Yy Zz',
]

export function LiquidGlassScreen({
  theme,
  reducedMotion,
}: {
  theme: DemoTheme
  reducedMotion: boolean
}) {
  const [effectIndex, setEffectIndex] = useState<number>(0)
  const effect: LiquidGlassEffect =
    effectIndex === 0 ? 'regular' : effectIndex === 1 ? 'clear' : 'none'

  const [tintId, setTintId] = useState<string>('ocean')
  const [schemeIndex, setSchemeIndex] = useState<number>(0)
  const colorScheme: LiquidGlassColorScheme =
    schemeIndex === 0 ? 'system' : schemeIndex === 1 ? 'light' : 'dark'

  const [shapeIndex, setShapeIndex] = useState<number>(0)
  const [spacing, setSpacing] = useState<number>(44)
  const [interactive, setInteractive] = useState<boolean>(true)
  const [motionPaused, setMotionPaused] = useState<boolean>(reducedMotion)
  const [pulseCount, setPulseCount] = useState<number>(0)

  const stageRef = useRef<ViewRef | null>(null)
  const [lensPos, setLensPos] = useState<{ x: number; y: number }>({ x: 74, y: 88 })
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 74, y: 88 })
  const lensPosRef = useRef<{ x: number; y: number }>({ x: 74, y: 88 })
  lensPosRef.current = lensPos

  const [phase, setPhase] = useState<number>(0)
  useEffect(() => {
    if (motionPaused) {
      return
    }
    let rafId = 0
    let fallbackTimer: ReturnType<typeof setInterval> | undefined
    let active = true
    const start = performance.now()
    const startFallback = () => {
      if (fallbackTimer !== undefined) {
        return
      }
      fallbackTimer = setInterval(() => {
        if (active) {
          setPhase((performance.now() - start) / 1000)
        }
      }, 33)
    }
    const scheduleNext = () => {
      try {
        rafId = requestAnimationFrame(tick)
      } catch {
        startFallback()
      }
    }
    const tick = () => {
      if (!active) {
        return
      }
      setPhase((performance.now() - start) / 1000)
      scheduleNext()
    }
    scheduleNext()
    return () => {
      active = false
      if (rafId !== 0) {
        cancelAnimationFrame(rafId)
      }
      if (fallbackTimer !== undefined) {
        clearInterval(fallbackTimer)
      }
    }
  }, [motionPaused])

  const dragGestures = useMemo(() => {
    const pan = new PanGestureRecognizer()
    pan.onPan = (recognizer, view) => {
      const parent = stageRef.current ?? view
      const tr = recognizer.translation(parent)
      if (recognizer.state === GestureRecognizerState.Began) {
        dragStartRef.current = { x: lensPosRef.current.x, y: lensPosRef.current.y }
      }
      const nextX = Math.max(20, Math.min(460, dragStartRef.current.x + tr.x))
      const nextY = Math.max(24, Math.min(200, dragStartRef.current.y + tr.y))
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

  const morphTap = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      setShapeIndex((idx) => (idx + 1) % 3)
    }
    return [tap]
  }, [])

  const resetTap = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      setLensPos({ x: 74, y: 88 })
      setShapeIndex(0)
    }
    return [tap]
  }, [])

  let activeTint: string | undefined
  for (const option of tintOptions) {
    if (option.id === tintId) {
      activeTint = option.value
    }
  }

  // Shape morphing geometry for the draggable lens and target lens.
  let lensWidth = 176
  let lensHeight = 84
  let lensRadius = 42
  if (shapeIndex === 1) {
    lensWidth = 160
    lensHeight = 116
    lensRadius = 22
  } else if (shapeIndex === 2) {
    lensWidth = 128
    lensHeight = 128
    lensRadius = 64
  }

  // Contrast-safe readable foreground over glass in both light and dark appearances.
  const effectiveGlassDark =
    colorScheme === 'dark' || (colorScheme === 'system' && theme.isDark)
  let glassTextPrimary = effectiveGlassDark ? '#ffffff' : '#0f172a'
  let glassTextSecondary = effectiveGlassDark ? '#e2e8f0' : '#1e293b'
  let glassTextBacking = effectiveGlassDark ? '#0b102058' : '#ffffff88'
  if (effect === 'clear') {
    glassTextPrimary = '#ffffff'
    glassTextSecondary = '#f1f5f9'
    glassTextBacking = '#0f172a70'
  }

  const bandShiftX = Math.round(Math.sin(phase * 0.65) * 38)
  const gradientWaveX = Math.round(Math.cos(phase * 0.5) * 64)

  return (
    <View layout={{ flex: 1, padding: 22, gap: 14 }}>
      <SectionHeading
        title={glassScreenTitle}
        subtitle={
          !isLiquidGlassSupported
            ? 'Liquid Glass is unavailable on this macOS version; rendering standard fallback views.'
            : canMerge
              ? 'Drag the lens across fine typography and color stripes to inspect live refraction and merging.'
              : 'Drag the lens across fine typography and color stripes to inspect the live acrylic material.'
        }
        theme={theme}
        rightSlot={
          <View layout={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <Button
              title={motionPaused ? 'Resume Backdrop' : 'Pause Backdrop'}
              symbolName={motionPaused ? 'play.fill' : 'pause.fill'}
              onPress={() => {
                setMotionPaused((prev) => !prev)
              }}
            />
            <Button
              title="Reset"
              variant="glass"
              onPress={() => {
                setLensPos({ x: 74, y: 88 })
                setShapeIndex(0)
                setEffectIndex(0)
                setTintId('ocean')
                setSpacing(44)
              }}
            />
          </View>
        }
      />

      <View
        ref={stageRef}
        style={{
          background: {
            type: 'linear-gradient',
            colors: theme.isDark
              ? ['#0f172a', '#1e1b4b', '#3b0764', '#0f172a']
              : ['#e0f2fe', '#ede9fe', '#fce7f3', '#ffedd5'],
            start: { x: 0, y: 0 },
            end: { x: 1, y: 1 },
          },
          cornerRadius: 16,
          borderColor: theme.cardBorder,
        }}
        layout={{ flex: 1, minHeight: 260, overflow: 'hidden', borderWidth: 1 }}
      >
        {/* High-contrast vertical stripe ribbons that shift gently for refraction clarity */}
        <View
          layout={{
            position: 'absolute',
            left: -48 + bandShiftX,
            top: 0,
            right: -48 - bandShiftX,
            bottom: 0,
            flexDirection: 'row',
            gap: 10,
            paddingHorizontal: 14,
          }}
        >
          {stripeColors.map((color, idx) => (
            <View
              key={idx}
              style={{
                background: {
                  type: 'linear-gradient',
                  colors: [color, idx % 2 === 0 ? '#ffffff55' : '#0f172a55', color],
                  start: { x: 0, y: 0 },
                  end: { x: 0, y: 1 },
                },
                opacity: theme.isDark ? 0.52 : 0.42,
              }}
              layout={{ flex: 1 }}
            />
          ))}
        </View>

        {/* Moving diagonal-feeling gradient ribbon */}
        <View
          style={{
            background: {
              type: 'linear-gradient',
              colors: ['#2563ebcc', '#9333eacc', '#ec4899cc', '#f59e0bcc'],
              start: { x: 0, y: 0.5 },
              end: { x: 1, y: 0.5 },
            },
            opacity: 0.55,
            cornerRadius: 24,
          }}
          layout={{
            position: 'absolute',
            left: 30 + gradientWaveX,
            top: 118,
            right: 30 - gradientWaveX,
            height: 76,
          }}
        />

        {/* Crisp fine-typography specimen sheet behind the glass so refraction distortion is unmistakable */}
        <View
          layout={{
            position: 'absolute',
            left: 20,
            right: 20,
            top: 18,
            bottom: 74,
            justifyContent: 'space-between',
          }}
        >
          {refractionSpecimens.map((line, index) => (
            <View
              key={index}
              layout={{ paddingHorizontal: 10 }}
            >
              <Text
                fontSize={index % 2 === 0 ? 26 : 18}
                fontWeight={index % 2 === 0 ? 'bold' : 'semibold'}
                color={theme.isDark ? '#f8fafc' : '#0f172a'}
                numberOfLines={1}
              >
                {line}
              </Text>
            </View>
          ))}
        </View>

        {/* Live Liquid Glass merging container with morphing shapes & floating glass toolbar cluster */}
        <LiquidGlassContainerView spacing={spacing} layout={{ flex: 1 }}>
          <LiquidGlassView
            effect={effect}
            interactive={interactive}
            tintColor={activeTint}
            colorScheme={colorScheme}
            animated={!motionPaused}
            style={{
              cornerRadius: lensRadius,
              background: isLiquidGlassSupported ? undefined : glassTextBacking,
            }}
            layout={{
              position: 'absolute',
              left: lensPos.x,
              top: lensPos.y,
              width: lensWidth,
              height: lensHeight,
              justifyContent: 'center',
              alignItems: 'center',
              padding: 10,
            }}
            gestureRecognizers={dragGestures}
          >
            <View
              style={{ background: isLiquidGlassSupported ? undefined : glassTextBacking, cornerRadius: 10 }}
              layout={{ paddingVertical: 5, paddingHorizontal: 10, alignItems: 'center', gap: 2 }}
            >
              <Text fontSize={13} fontWeight="bold" color={glassTextPrimary}>
                Drag Lens
              </Text>
              <Text fontSize={11} color={glassTextSecondary}>
                {`${Math.round(lensPos.x)}, ${Math.round(lensPos.y)}`}
              </Text>
            </View>
          </LiquidGlassView>

          <LiquidGlassView
            effect={effect}
            interactive={interactive}
            tintColor={activeTint}
            colorScheme={colorScheme}
            animated={!motionPaused}
            style={{
              cornerRadius: lensRadius,
              background: isLiquidGlassSupported ? undefined : glassTextBacking,
            }}
            layout={{
              position: 'absolute',
              left: 300,
              top: 72,
              width: lensWidth,
              height: lensHeight,
              justifyContent: 'center',
              alignItems: 'center',
              padding: 10,
            }}
          >
            <View
              style={{ background: isLiquidGlassSupported ? undefined : glassTextBacking, cornerRadius: 10 }}
              layout={{ paddingVertical: 5, paddingHorizontal: 10, alignItems: 'center', gap: 2 }}
            >
              <Text fontSize={13} fontWeight="bold" color={glassTextPrimary}>
                Target Lens
              </Text>
              <Text fontSize={11} color={glassTextSecondary}>
                {canMerge ? `Merge ${Math.round(spacing)}pt` : 'Acrylic'}
              </Text>
            </View>
          </LiquidGlassView>

          {/* Floating Glass Toolbar Cluster */}
          <View
            layout={{
              position: 'absolute',
              left: 14,
              right: 14,
              bottom: 12,
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <View layout={{ flexDirection: 'row', gap: 6 }}>
              <LiquidGlassView
                effect={effect}
                interactive={interactive}
                tintColor={activeTint}
                colorScheme={colorScheme}
                animated={!motionPaused}
                style={{
                  cornerRadius: 16,
                  background: isLiquidGlassSupported ? undefined : glassTextBacking,
                }}
                layout={{ paddingVertical: 6, paddingHorizontal: 10 }}
                gestureRecognizers={pulseTap}
              >
                <View
                  style={{ background: isLiquidGlassSupported ? undefined : glassTextBacking, cornerRadius: 8 }}
                  layout={{ paddingVertical: 2, paddingHorizontal: 6 }}
                >
                  <Text fontSize={12} fontWeight="semibold" color={glassTextPrimary}>
                    Pulse
                  </Text>
                </View>
              </LiquidGlassView>

              <LiquidGlassView
                effect={effect}
                interactive={interactive}
                tintColor={activeTint}
                colorScheme={colorScheme}
                animated={!motionPaused}
                style={{
                  cornerRadius: 16,
                  background: isLiquidGlassSupported ? undefined : glassTextBacking,
                }}
                layout={{ paddingVertical: 6, paddingHorizontal: 10 }}
                gestureRecognizers={morphTap}
              >
                <View
                  style={{ background: isLiquidGlassSupported ? undefined : glassTextBacking, cornerRadius: 8 }}
                  layout={{ paddingVertical: 2, paddingHorizontal: 6 }}
                >
                  <Text fontSize={12} fontWeight="semibold" color={glassTextPrimary}>
                    Morph Shape
                  </Text>
                </View>
              </LiquidGlassView>

              <LiquidGlassView
                effect={effect}
                interactive={interactive}
                tintColor={activeTint}
                colorScheme={colorScheme}
                animated={!motionPaused}
                style={{
                  cornerRadius: 16,
                  background: isLiquidGlassSupported ? undefined : glassTextBacking,
                }}
                layout={{ paddingVertical: 6, paddingHorizontal: 10 }}
                gestureRecognizers={resetTap}
              >
                <View
                  style={{ background: isLiquidGlassSupported ? undefined : glassTextBacking, cornerRadius: 8 }}
                  layout={{ paddingVertical: 2, paddingHorizontal: 6 }}
                >
                  <Text fontSize={12} fontWeight="semibold" color={glassTextPrimary}>
                    Reset Lenses
                  </Text>
                </View>
              </LiquidGlassView>
            </View>

            <LiquidGlassView
              effect={effect}
              interactive={false}
              tintColor={activeTint}
              colorScheme={colorScheme}
              animated={!motionPaused}
              style={{
                cornerRadius: 16,
                background: isLiquidGlassSupported ? undefined : glassTextBacking,
              }}
              layout={{ paddingVertical: 6, paddingHorizontal: 10 }}
            >
              <View
                style={{ background: isLiquidGlassSupported ? undefined : glassTextBacking, cornerRadius: 8 }}
                layout={{ paddingVertical: 2, paddingHorizontal: 6 }}
              >
                <Text fontSize={12} fontWeight="semibold" color={glassTextPrimary}>
                  {`Pulses: ${pulseCount}`}
                </Text>
              </View>
            </LiquidGlassView>
          </View>
        </LiquidGlassContainerView>
      </View>

      {/* Controls for the glass parameters */}
      <Card theme={theme} padding={14} gap={10}>
        <View layout={{ flexDirection: 'row', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text fontSize={12} fontWeight="medium" color={theme.textSecondary}>
              Material
            </Text>
            <SegmentedControl
              segments={styleSegments}
              selectedIndex={effectIndex}
              onSelect={(index) => {
                setEffectIndex(index)
              }}
            />
          </View>

          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text fontSize={12} fontWeight="medium" color={theme.textSecondary}>
              Tint
            </Text>
            <PopUpButton
              options={tintSelectOptions}
              selectedId={tintId}
              onSelect={(id) => {
                setTintId(id)
              }}
            />
          </View>

          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text fontSize={12} fontWeight="medium" color={theme.textSecondary}>
              Shape
            </Text>
            <SegmentedControl
              segments={shapeSegments}
              selectedIndex={shapeIndex}
              onSelect={(index) => {
                setShapeIndex(index)
              }}
            />
          </View>
        </View>

        <View layout={{ flexDirection: 'row', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text fontSize={12} fontWeight="medium" color={theme.textSecondary}>
              Scheme
            </Text>
            <SegmentedControl
              segments={schemeSegments}
              selectedIndex={schemeIndex}
              onSelect={(index) => {
                setSchemeIndex(index)
              }}
            />
          </View>

          {canMerge ? (
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 200 }}>
              <Text fontSize={12} fontWeight="medium" color={theme.textSecondary}>
                {`Merge (${Math.round(spacing)}pt)`}
              </Text>
              <Slider
                value={spacing}
                min={0}
                max={80}
                onValueChange={(next) => {
                  setSpacing(Math.round(next))
                }}
                layout={{ flex: 1 }}
              />
            </View>
          ) : null}

          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text fontSize={12} fontWeight="medium" color={theme.textSecondary}>
              Interactive
            </Text>
            <Switch
              value={interactive}
              onValueChange={(next) => {
                setInteractive(next)
              }}
            />
          </View>
        </View>
      </Card>
    </View>
  )
}
