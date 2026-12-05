import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { Linking } from 'nitro-ui-core'
import { isDesktopSupported, isMacOS } from 'nitro-ui-desktop'
import { isLiquidGlassSupported, LiquidGlassView } from 'nitro-ui-glass'
import { Platform } from 'nitro-ui-macos'
import {
  Appearance,
  Image,
  ScrollView,
  ScrollViewContent,
  TapGestureRecognizer,
  Text,
  useColorScheme,
  useSafeAreaInsets,
  View,
  type ColorSchemeOverride,
} from 'nitro-ui-renderer'
import { ActionButton } from './ActionButton'
import logo from './assets/logo.svg'
import type { AppTheme } from './theme'

export interface ChecklistItem {
  id: number
  title: string
  done: boolean
}

const contentPadding = Platform.select({ ios: 20, android: 20, macos: 28 })
const platformBadge = Platform.select({
  ios: 'iOS · UIKit',
  android: 'Android · Views',
  macos: 'macOS · AppKit',
})
const navigationLabel = Platform.select({
  ios: 'Bottom tabs',
  android: 'Bottom tabs',
  macos: 'Split view sidebar',
})
const fallbackSelectLabel = Platform.select({
  ios: 'ios fallback',
  android: 'android branch',
})

function ScreenContainer({ children }: { children: ReactNode }) {
  const safeArea = useSafeAreaInsets()
  return (
    <ScrollView
      showsVerticalScrollIndicator={true}
      showsHorizontalScrollIndicator={false}
      contentInsetAdjustmentBehavior="never"
      layout={{ flex: 1 }}
    >
      <ScrollViewContent
        layout={{
          paddingTop: safeArea.top + contentPadding,
          paddingBottom: safeArea.bottom + contentPadding,
          paddingHorizontal: contentPadding,
          gap: 16,
        }}
      >
        {children}
      </ScrollViewContent>
    </ScrollView>
  )
}

function Card({ theme, children }: { theme: AppTheme; children: ReactNode }) {
  return (
    <View
      style={{ background: theme.card, cornerRadius: 14, borderColor: theme.cardBorder }}
      layout={{ padding: 16, gap: 10, borderWidth: 1 }}
    >
      {children}
    </View>
  )
}

function KeyValueRow({
  label,
  value,
  theme,
}: {
  label: string
  value: string
  theme: AppTheme
}) {
  return (
    <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
      <Text fontSize={14} color={theme.textMuted}>
        {label}
      </Text>
      <Text
        fontSize={14}
        fontWeight="semibold"
        color={theme.text}
        textAlign="end"
        layout={{ flexShrink: 1 }}
      >
        {value}
      </Text>
    </View>
  )
}

export function OverviewScreen({
  theme,
  remainingCount,
  totalCount,
  openWindows,
  dockBadgeEnabled,
  onToggleDockBadge,
  onOpenCompanion,
  onAddTask,
}: {
  theme: AppTheme
  remainingCount: number
  totalCount: number
  openWindows: number
  dockBadgeEnabled: boolean
  onToggleDockBadge: () => void
  onOpenCompanion: () => void
  onAddTask: () => void
}) {
  const completedCount = totalCount - remainingCount

  return (
    <ScreenContainer>
      <View layout={{ gap: 10 }}>
        <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <Image image={logo} layout={{ width: 112, height: 50 }} />
          <View
            style={{ background: theme.accentSoft, cornerRadius: 999 }}
            layout={{ paddingVertical: 5, paddingHorizontal: 12 }}
          >
            <Text fontSize={12} fontWeight="semibold" color={theme.accent}>
              {platformBadge}
            </Text>
          </View>
        </View>
        <Text fontSize={26} fontWeight="bold" color={theme.text}>
          Shared NitroUI App
        </Text>
        <Text fontSize={14} color={theme.textMuted}>
          One TypeScript screen tree running on iOS and macOS with adaptive navigation and guarded desktop APIs.
        </Text>
      </View>

      <Card theme={theme}>
        <Text fontSize={12} fontWeight="semibold" color={theme.textMuted}>
          RUNTIME SUMMARY
        </Text>
        <KeyValueRow label="Platform.OS" value={Platform.OS} theme={theme} />
        <KeyValueRow label="Navigation" value={navigationLabel} theme={theme} />
        <KeyValueRow label="Desktop APIs" value={isDesktopSupported() ? 'Enabled' : 'Guarded off'} theme={theme} />
        <KeyValueRow label="Liquid Glass" value={isLiquidGlassSupported ? 'Available' : 'Fallback'} theme={theme} />
        <KeyValueRow
          label="Checklist"
          value={`${completedCount}/${totalCount} done (${remainingCount} left)`}
          theme={theme}
        />
      </Card>

      {isDesktopSupported() ? (
        <Card theme={theme}>
          <Text fontSize={12} fontWeight="semibold" color={theme.textMuted}>
            DESKTOP FEATURES (NITRO-UI-DESKTOP)
          </Text>
          <Text fontSize={13} color={theme.textMuted}>
            {`Menu bar shortcuts Cmd+1..3 switch sections. Companion windows: ${openWindows}.`}
          </Text>
          <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <ActionButton
              title="Open Companion Window"
              symbolName="macwindow.badge.plus"
              emphasis="primary"
              theme={theme}
              onPress={onOpenCompanion}
            />
            <ActionButton
              title={dockBadgeEnabled ? 'Clear Dock Badge' : 'Show Dock Badge'}
              symbolName="app.badge"
              theme={theme}
              onPress={onToggleDockBadge}
            />
            <ActionButton
              title="Add Item"
              symbolName="plus"
              theme={theme}
              onPress={onAddTask}
            />
          </View>
        </Card>
      ) : (
        <Card theme={theme}>
          <Text fontSize={12} fontWeight="semibold" color={theme.textMuted}>
            CROSS-PLATFORM GUARD
          </Text>
          <Text fontSize={13} color={theme.textMuted}>
            nitro-ui-desktop is imported by this same bundle without touching desktop HybridObjects on mobile. Desktop windows, menus, and Dock badge stay guarded behind isDesktopSupported() and isMacOS().
          </Text>
          <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <ActionButton
              title="Add Checklist Item"
              emphasis="primary"
              theme={theme}
              onPress={onAddTask}
            />
            <ActionButton
              title="NitroUI Docs"
              theme={theme}
              onPress={() => {
                Linking.openURL('https://nitro-ui.com').catch(console.error)
              }}
            />
          </View>
        </Card>
      )}
    </ScreenContainer>
  )
}

function ChecklistRow({
  item,
  theme,
  onToggle,
}: {
  item: ChecklistItem
  theme: AppTheme
  onToggle: (id: number) => void
}) {
  const onToggleRef = useRef(onToggle)
  const itemIdRef = useRef(item.id)
  useEffect(() => {
    onToggleRef.current = onToggle
    itemIdRef.current = item.id
  }, [onToggle, item.id])

  const tapGestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      onToggleRef.current(itemIdRef.current)
    }
    return [tap]
  }, [])

  return (
    <View
      style={{
        background: theme.card,
        cornerRadius: 12,
        borderColor: item.done ? theme.successSoft : theme.cardBorder,
      }}
      layout={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 12,
        paddingHorizontal: 14,
        borderWidth: 1,
        gap: 12,
      }}
      gestureRecognizers={tapGestures}
    >
      <View layout={{ flex: 1 }}>
        <Text fontSize={15} color={item.done ? theme.textMuted : theme.text}>
          {item.title}
        </Text>
      </View>
      <View
        style={{
          background: item.done ? theme.successSoft : theme.subtle,
          cornerRadius: 999,
        }}
        layout={{ paddingVertical: 4, paddingHorizontal: 10 }}
      >
        <Text fontSize={12} fontWeight="semibold" color={item.done ? theme.success : theme.textMuted}>
          {item.done ? 'Done' : 'Open'}
        </Text>
      </View>
    </View>
  )
}

export function ChecklistScreen({
  theme,
  items,
  onToggle,
  onAdd,
  onReset,
}: {
  theme: AppTheme
  items: ChecklistItem[]
  onToggle: (id: number) => void
  onAdd: () => void
  onReset: () => void
}) {
  const remaining = items.filter((item) => !item.done).length
  const badgeHint = Platform.select({
    ios: 'Updates the native tab bar badge.',
    android: 'Updates the tab bar badge.',
    macos: 'Updates the sidebar badge and macOS Dock badge.',
  })

  return (
    <ScreenContainer>
      <View layout={{ gap: 6 }}>
        <Text fontSize={24} fontWeight="bold" color={theme.text}>
          Checklist
        </Text>
        <Text fontSize={14} color={theme.textMuted}>
          {`${remaining} remaining · ${badgeHint}`}
        </Text>
      </View>

      <View layout={{ flexDirection: 'row', gap: 10 }}>
        <ActionButton title="Add Item" symbolName="plus" emphasis="primary" theme={theme} onPress={onAdd} />
        <ActionButton title="Reset" symbolName="arrow.counterclockwise" theme={theme} onPress={onReset} />
      </View>

      <View layout={{ gap: 10 }}>
        {items.map((item) => (
          <ChecklistRow key={item.id} item={item} theme={theme} onToggle={onToggle} />
        ))}
      </View>
    </ScreenContainer>
  )
}

export function PlatformScreen({
  theme,
  appearanceMode,
  onChangeAppearance,
}: {
  theme: AppTheme
  appearanceMode: ColorSchemeOverride
  onChangeAppearance: (mode: ColorSchemeOverride) => void
}) {
  const colorScheme = useColorScheme()

  const applyMode = (mode: ColorSchemeOverride) => {
    onChangeAppearance(mode)
    Appearance.setColorScheme(mode)
  }

  return (
    <ScreenContainer>
      <View layout={{ gap: 6 }}>
        <Text fontSize={24} fontWeight="bold" color={theme.text}>
          Platform Details
        </Text>
        <Text fontSize={14} color={theme.textMuted}>
          Compile-time Platform resolution on macOS and runtime delegation on mobile.
        </Text>
      </View>

      <Card theme={theme}>
        <Text fontSize={12} fontWeight="semibold" color={theme.textMuted}>
          PLATFORM.SELECT VALUES
        </Text>
        <KeyValueRow label="Platform.OS" value={Platform.OS} theme={theme} />
        <KeyValueRow label="With macos key" value={platformBadge} theme={theme} />
        <KeyValueRow label="Without macos key" value={fallbackSelectLabel} theme={theme} />
        <KeyValueRow label="Content padding" value={`${contentPadding} pt`} theme={theme} />
        <KeyValueRow label="isDesktopSupported()" value={String(isDesktopSupported())} theme={theme} />
        <KeyValueRow label="isMacOS()" value={String(isMacOS())} theme={theme} />
      </Card>

      <Card theme={theme}>
        <Text fontSize={12} fontWeight="semibold" color={theme.textMuted}>
          APPEARANCE
        </Text>
        <KeyValueRow label="Active color scheme" value={colorScheme} theme={theme} />
        <KeyValueRow label="Override" value={appearanceMode} theme={theme} />
        <View layout={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
          <ActionButton
            title="Auto"
            emphasis={appearanceMode === 'auto' ? 'primary' : 'secondary'}
            theme={theme}
            onPress={() => applyMode('auto')}
          />
          <ActionButton
            title="Light"
            emphasis={appearanceMode === 'light' ? 'primary' : 'secondary'}
            theme={theme}
            onPress={() => applyMode('light')}
          />
          <ActionButton
            title="Dark"
            emphasis={appearanceMode === 'dark' ? 'primary' : 'secondary'}
            theme={theme}
            onPress={() => applyMode('dark')}
          />
        </View>
      </Card>

      {isLiquidGlassSupported ? (
        <LiquidGlassView
          effect="regular"
          style={{ cornerRadius: 14 }}
          layout={{ padding: 16, gap: 6 }}
        >
          <Text fontSize={15} fontWeight="semibold" color={theme.text}>
            Liquid Glass Surface
          </Text>
          <Text fontSize={13} color={theme.textMuted}>
            Rendered with UIGlassEffect on iOS 26+ and NSGlassEffectView on macOS 26+.
          </Text>
        </LiquidGlassView>
      ) : (
        <Card theme={theme}>
          <Text fontSize={15} fontWeight="semibold" color={theme.text}>
            Standard Surface Fallback
          </Text>
          <Text fontSize={13} color={theme.textMuted}>
            isLiquidGlassSupported is false on this OS version, so a plain card renders instead.
          </Text>
        </Card>
      )}
    </ScreenContainer>
  )
}
