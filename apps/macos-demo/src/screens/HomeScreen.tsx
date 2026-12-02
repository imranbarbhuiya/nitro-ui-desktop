import { useEffect, useState } from 'react'
import { Platform } from 'nitro-ui-core'
import { DesktopApp } from 'nitro-ui-desktop'
import { isLiquidGlassSupported } from 'nitro-ui-glass'
import { ScrollView, ScrollViewContent, Text, View } from 'nitro-ui-renderer'
import { Card, DemoButton, MetricTile, SectionHeading } from '../components/DemoPrimitives'
import { getNativeWindowSize, showNativeAboutPanel } from '../host'
import type { DemoTheme } from '../theme'

export function HomeScreen({
  theme,
  reducedMotion,
}: {
  theme: DemoTheme
  reducedMotion: boolean
}) {
  const [count, setCount] = useState(0)
  const [step, setStep] = useState(1)
  const [windowSize, setWindowSize] = useState(() => getNativeWindowSize())
  const [displaysCount, setDisplaysCount] = useState(() => DesktopApp.getScreens().length)

  useEffect(() => {
    const interval = setInterval(() => {
      const next = getNativeWindowSize()
      setWindowSize((prev) => {
        if (Math.abs(prev.width - next.width) < 0.5 && Math.abs(prev.height - next.height) < 0.5) {
          return prev
        }
        return next
      })
    }, 100)
    const displaySub = DesktopApp.onScreensChanged((displays) => {
      setDisplaysCount(displays.length)
    })
    return () => {
      clearInterval(interval)
      displaySub.remove()
    }
  }, [])

  const widthRounded = Math.round(windowSize.width)
  const heightRounded = Math.round(windowSize.height)
  const aspect = heightRounded > 0 ? (widthRounded / heightRounded).toFixed(2) : '0.00'
  let layoutClass = 'Compact (900+)'
  if (widthRounded >= 1220) {
    layoutClass = 'Wide (1220+)'
  } else if (widthRounded >= 1040) {
    layoutClass = 'Standard (1040+)'
  }

  return (
    <ScrollView
      showsVerticalScrollIndicator={true}
      showsHorizontalScrollIndicator={false}
      contentInsetAdjustmentBehavior="never"
      layout={{ flex: 1 }}
    >
      <ScrollViewContent layout={{ padding: 24, gap: 18 }}>
        <SectionHeading
          title="NitroUI Desktop Lab"
          subtitle="Native AppKit renderer, Liquid Glass materials, 100k-row recycling lists, and macOS desktop integration."
          theme={theme}
          rightSlot={
            <DemoButton
              label="About"
              theme={theme}
              compact={true}
              onPress={() => {
                showNativeAboutPanel()
              }}
              tooltip="Show standard macOS About panel"
            />
          }
        />

        <View layout={{ flexDirection: 'row', gap: 12 }}>
          <MetricTile
            label="Platform"
            value={Platform.OS === 'macos' ? 'macOS AppKit' : Platform.OS}
            detail="Static Hermes + Starlight"
            theme={theme}
          />
          <MetricTile
            label="Liquid Glass"
            value={isLiquidGlassSupported ? 'Supported' : 'Fallback'}
            detail={isLiquidGlassSupported ? 'NSGlassEffectView active' : 'Plain view fallback'}
            theme={theme}
            accentColor={isLiquidGlassSupported ? theme.success : theme.warning}
          />
          <MetricTile
            label="Appearance"
            value={theme.isDark ? 'Dark' : 'Light'}
            detail={reducedMotion ? 'Reduced motion on' : 'Standard motion'}
            theme={theme}
          />
          <MetricTile
            label="Displays"
            value={String(displaysCount)}
            detail={`Window ${widthRounded} × ${heightRounded}`}
            theme={theme}
          />
        </View>

        <View layout={{ flexDirection: 'row', gap: 16 }}>
          <Card theme={theme} flex={1} gap={14}>
            <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <View layout={{ gap: 2, flex: 1 }}>
                <Text fontSize={15} fontWeight="semibold" color={theme.textPrimary}>
                  Interactive Counter
                </Text>
                <Text fontSize={12} color={theme.textSecondary}>
                  Native pointer hover, press, focus ring, and keyboard activation.
                </Text>
              </View>
              <View
                style={{
                  background: theme.accentSoft,
                  cornerRadius: 10,
                }}
                layout={{ paddingVertical: 6, paddingHorizontal: 14, flexShrink: 0 }}
              >
                <Text fontSize={22} fontWeight="bold" color={theme.accent}>
                  {String(count)}
                </Text>
              </View>
            </View>

            <View layout={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <DemoButton
                label="Increment"
                variant="primary"
                theme={theme}
                onPress={() => {
                  setCount((value) => value + step)
                }}
              />
              <DemoButton
                label="Decrement"
                theme={theme}
                onPress={() => {
                  setCount((value) => value - step)
                }}
              />
              <DemoButton
                label="Reset"
                theme={theme}
                onPress={() => {
                  setCount(0)
                }}
              />
            </View>

            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text fontSize={12} color={theme.textSecondary}>
                Step size:
              </Text>
              {[1, 5, 10].map((candidate) => (
                <DemoButton
                  key={candidate}
                  label={`+${candidate}`}
                  compact={true}
                  active={step === candidate}
                  theme={theme}
                  onPress={() => {
                    setStep(candidate)
                  }}
                />
              ))}
            </View>
          </Card>

          <Card theme={theme} flex={1} gap={12}>
            <View layout={{ gap: 2 }}>
              <Text fontSize={15} fontWeight="semibold" color={theme.textPrimary}>
                Live Window Resize
              </Text>
              <Text fontSize={12} color={theme.textSecondary}>
                Drag any window edge from 900 × 600 upward to verify synchronous Starlight reflow.
              </Text>
            </View>

            <View layout={{ flexDirection: 'row', gap: 10 }}>
              <View
                style={{ background: theme.subtleBg, cornerRadius: 8 }}
                layout={{ flex: 1, padding: 10, gap: 2 }}
              >
                <Text fontSize={11} color={theme.textSecondary}>
                  Content Size
                </Text>
                <Text fontSize={16} fontWeight="bold" color={theme.textPrimary}>
                  {`${widthRounded} × ${heightRounded}`}
                </Text>
              </View>
              <View
                style={{ background: theme.subtleBg, cornerRadius: 8 }}
                layout={{ flex: 1, padding: 10, gap: 2 }}
              >
                <Text fontSize={11} color={theme.textSecondary}>
                  Breakpoint
                </Text>
                <Text fontSize={15} fontWeight="semibold" color={theme.accent}>
                  {layoutClass}
                </Text>
              </View>
            </View>

            <View layout={{ gap: 6 }}>
              <View layout={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text fontSize={11} color={theme.textSecondary}>
                  {`Aspect ratio ${aspect}:1`}
                </Text>
                <Text fontSize={11} color={theme.textTertiary}>
                  Min 900 × 600
                </Text>
              </View>
              <View
                style={{ background: theme.subtleBg, cornerRadius: 6 }}
                layout={{ height: 10, overflow: 'hidden' }}
              >
                <View
                  style={{ background: theme.accent, cornerRadius: 6 }}
                  layout={{
                    height: 10,
                    width: `${Math.min(100, Math.max(18, Math.round(((widthRounded - 700) / 800) * 100)))}%`,
                  }}
                />
              </View>
            </View>
          </Card>
        </View>

        <Card theme={theme} gap={8}>
          <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
            Keyboard Shortcuts
          </Text>
          <View layout={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            {[
              { key: '⌘1', label: 'Home' },
              { key: '⌘2', label: 'Liquid Glass' },
              { key: '⌘3', label: '100k List' },
              { key: '⌘4', label: 'Input & IME' },
              { key: '⌘5', label: 'Desktop APIs' },
            ].map((item) => (
              <View
                key={item.key}
                style={{ background: theme.subtleBg, cornerRadius: 8, borderColor: theme.cardBorder }}
                layout={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 10, borderWidth: 1 }}
              >
                <Text fontSize={11} fontWeight="bold" color={theme.accent}>
                  {item.key}
                </Text>
                <Text fontSize={12} color={theme.textSecondary}>
                  {item.label}
                </Text>
              </View>
            ))}
          </View>
          <Text fontSize={11} color={theme.textTertiary}>
            Unofficial experiment built on NitroUI
          </Text>
        </Card>
      </ScrollViewContent>
    </ScrollView>
  )
}
