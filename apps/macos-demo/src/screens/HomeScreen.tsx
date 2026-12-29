import { useEffect, useState } from 'react'
import { Platform } from 'nitro-ui-macos'
import {
  Button,
  DesktopApp,
  ProgressIndicator,
  SegmentedControl,
  Stepper,
  type SegmentedSegment,
} from 'nitro-ui-desktop'
import { isLiquidGlassSupported } from 'nitro-ui-glass'
import { useSplitView } from 'nitro-ui-navigation'
import { ScrollView, ScrollViewContent, Text, View, type ViewController } from 'nitro-ui-renderer'
import { Card, MetricTile, SectionHeading } from '../components/DemoPrimitives'
import { showNativeAboutPanel } from '../host'
import type { DemoTheme } from '../theme'

const stepSegments: SegmentedSegment[] = [
  { id: '1', label: '+1' },
  { id: '5', label: '+5' },
  { id: '10', label: '+10' },
]

export function HomeScreen({
  theme,
  reducedMotion,
  rootController,
  onNavigate,
}: {
  theme: DemoTheme
  reducedMotion: boolean
  /** The window's root controller. `useRootContext` returns the detail column's here. */
  rootController: ViewController
  onNavigate: (screen: 'controls' | 'glass' | 'list' | 'input' | 'desktop') => void
}) {
  const splitView = useSplitView()
  const [count, setCount] = useState(0)
  const [stepIndex, setStepIndex] = useState(0)
  const step = stepIndex === 0 ? 1 : stepIndex === 1 ? 5 : 10
  const [windowSize, setWindowSize] = useState(() => rootController.view.getFrame())
  const [displaysCount, setDisplaysCount] = useState(() => DesktopApp.getScreens().length)

  useEffect(() => {
    const readWindowSize = () => {
      setWindowSize(rootController.view.getFrame())
    }
    // The window can have been resized since the first render.
    readWindowSize()
    const sizeSub = rootController.addOnSizeChangedListener(readWindowSize)
    const displaySub = DesktopApp.onScreensChanged((displays) => {
      setDisplaysCount(displays.length)
    })
    return () => {
      sizeSub.remove()
      displaySub.remove()
    }
  }, [rootController])

  const widthRounded = Math.round(windowSize.width)
  const heightRounded = Math.round(windowSize.height)
  const aspect = heightRounded > 0 ? (widthRounded / heightRounded).toFixed(2) : '0.00'
  let layoutClass = 'Compact'
  if (widthRounded >= 1180) {
    layoutClass = 'Wide'
  } else if (widthRounded >= 1020) {
    layoutClass = 'Standard'
  }
  const widthProgress = Math.min(100, Math.max(0, Math.round(((widthRounded - 900) / 500) * 100)))

  return (
    <ScrollView
      showsVerticalScrollIndicator={true}
      showsHorizontalScrollIndicator={false}
      contentInsetAdjustmentBehavior="never"
      layout={{ flex: 1 }}
    >
      <ScrollViewContent layout={{ padding: 22, gap: 16 }}>
        <SectionHeading
          title="Overview"
          subtitle="Native macOS split view, source list, toolbar, controls, and Liquid Glass."
          theme={theme}
          rightSlot={
            <View layout={{ flexDirection: 'row', gap: 8 }}>
              <Button
                title={splitView.isInspectorVisible ? 'Hide Inspector' : 'Inspector'}
                symbolName="sidebar.trailing"
                onPress={() => {
                  if (splitView.isInspectorVisible) {
                    splitView.hideInspector()
                  } else {
                    splitView.showInspector()
                  }
                }}
              />
              <Button
                title="About"
                tooltip="Show standard macOS About panel"
                onPress={() => {
                  showNativeAboutPanel()
                }}
              />
            </View>
          }
        />

        <View layout={{ flexDirection: 'row', gap: 12 }}>
          <MetricTile
            label="Platform"
            value={Platform.OS === 'macos' ? 'macOS' : Platform.OS}
            detail="AppKit target"
            theme={theme}
          />
          <MetricTile
            label="Liquid Glass"
            value={isLiquidGlassSupported ? 'Available' : 'Fallback'}
            detail={isLiquidGlassSupported ? 'System glass active' : 'Standard surface'}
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
            detail={`${widthRounded} × ${heightRounded}`}
            theme={theme}
          />
        </View>

        <View layout={{ flexDirection: 'row', gap: 14 }}>
          <Card theme={theme} flex={1} gap={14}>
            <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <View layout={{ gap: 2, flex: 1 }}>
                <Text fontSize={15} fontWeight="semibold" color={theme.textPrimary}>
                  Counter
                </Text>
                <Text fontSize={12} color={theme.textSecondary}>
                  Native push buttons, stepper, and segmented step selector.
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

            <View layout={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <Button
                title="Increment"
                variant="default"
                onPress={() => {
                  setCount((value) => value + step)
                }}
              />
              <Button
                title="Decrement"
                onPress={() => {
                  setCount((value) => value - step)
                }}
              />
              <Button
                title="Reset"
                onPress={() => {
                  setCount(0)
                }}
              />
              <Stepper
                value={count}
                min={-1000}
                max={1000}
                step={step}
                onValueChange={(next) => {
                  setCount(Math.round(next))
                }}
              />
            </View>

            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text fontSize={12} color={theme.textSecondary}>
                Step size
              </Text>
              <SegmentedControl
                segments={stepSegments}
                selectedIndex={stepIndex}
                onSelect={(index) => {
                  setStepIndex(index)
                }}
              />
            </View>
          </Card>

          <Card theme={theme} flex={1} gap={12}>
            <View layout={{ gap: 2 }}>
              <Text fontSize={15} fontWeight="semibold" color={theme.textPrimary}>
                Window Geometry
              </Text>
              <Text fontSize={12} color={theme.textSecondary}>
                Live measurements updated as the window or split divider resizes.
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
                  Layout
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
                  {`Sidebar: ${splitView.displayMode === 'detailOnly' ? 'Hidden' : 'Visible'}`}
                </Text>
              </View>
              <ProgressIndicator variant="bar" value={widthProgress} min={0} max={100} />
            </View>
          </Card>
        </View>

        <View layout={{ flexDirection: 'row', gap: 14 }}>
          <Card theme={theme} flex={1} gap={12}>
            <View layout={{ gap: 2 }}>
              <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
                Explore Sections
              </Text>
              <Text fontSize={12} color={theme.textSecondary}>
                Use the sidebar, the View menu, or these shortcuts to open each area.
              </Text>
            </View>
            <View layout={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <Button
                title="Inbox"
                symbolName="tray"
                onPress={() => {
                  onNavigate('list')
                }}
              />
              <Button
                title="Controls"
                symbolName="slider.horizontal.3"
                onPress={() => {
                  onNavigate('controls')
                }}
              />
              <Button
                title="Liquid Glass"
                symbolName="sparkles"
                onPress={() => {
                  onNavigate('glass')
                }}
              />
              <Button
                title="Composer"
                symbolName="square.and.pencil"
                onPress={() => {
                  onNavigate('input')
                }}
              />
              <Button
                title="Desktop APIs"
                symbolName="macwindow.on.rectangle"
                onPress={() => {
                  onNavigate('desktop')
                }}
              />
            </View>
          </Card>

          <Card theme={theme} flex={1} gap={10}>
            <View layout={{ gap: 2 }}>
              <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
                Workspace Shortcuts
              </Text>
              <Text fontSize={12} color={theme.textSecondary}>
                Registered in the native View menu bar with standard macOS key equivalents.
              </Text>
            </View>
            <View layout={{ gap: 6 }}>
              <View layout={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text fontSize={12} color={theme.textSecondary}>
                  Switch sections
                </Text>
                <Text fontSize={12} fontWeight="semibold" color={theme.textPrimary}>
                  ⌘1 – ⌘6
                </Text>
              </View>
              <View layout={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text fontSize={12} color={theme.textSecondary}>
                  Toggle Sidebar
                </Text>
                <Text fontSize={12} fontWeight="semibold" color={theme.textPrimary}>
                  ⌥⌘S
                </Text>
              </View>
              <View layout={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text fontSize={12} color={theme.textSecondary}>
                  Toggle Inspector
                </Text>
                <Text fontSize={12} fontWeight="semibold" color={theme.textPrimary}>
                  ⌥⌘I
                </Text>
              </View>
            </View>
          </Card>
        </View>
      </ScrollViewContent>
    </ScrollView>
  )
}
