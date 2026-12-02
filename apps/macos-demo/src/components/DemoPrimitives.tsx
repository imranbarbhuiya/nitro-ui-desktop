import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { useDesktopInteraction, type DesktopInteractionOptions } from 'nitro-ui-desktop'
import { Image, TapGestureRecognizer, Text, View, type ViewRef } from 'nitro-ui-renderer'
import { ImageFactory } from 'nitro-ui-renderer/hybrids'
import type { DemoTheme } from '../theme'

export type ButtonVariant = 'primary' | 'secondary' | 'subtle' | 'danger'

export function DemoButton({
  label,
  theme,
  onPress,
  variant = 'secondary',
  compact = false,
  active = false,
  tooltip,
}: {
  label: string
  theme: DemoTheme
  onPress: () => void
  variant?: ButtonVariant
  compact?: boolean
  active?: boolean
  tooltip?: string
}) {
  const ref = useRef<ViewRef | null>(null)
  const [hovered, setHovered] = useState(false)
  const [pressed, setPressed] = useState(false)
  const [focused, setFocused] = useState(false)

  const trigger = useCallback(() => {
    setPressed(true)
    onPress()
    setTimeout(() => {
      setPressed(false)
    }, 110)
  }, [onPress])

  const tapGestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      trigger()
    }
    return [tap]
  }, [trigger])

  const interactionOptions = useMemo<DesktopInteractionOptions>(
    () => ({
      cursor: 'pointer',
      tooltip: tooltip,
      focusable: true,
      showsFocusRing: true,
      onHoverChange: (isHovered: boolean) => {
        setHovered(isHovered)
      },
      onFocusChange: (isFocused: boolean) => {
        setFocused(isFocused)
      },
      onKeyDown: (event: { key: string }) => {
        if (event.key === 'Enter' || event.key === ' ') {
          trigger()
          return true
        }
        return false
      },
    }),
    [tooltip, trigger],
  )
  useDesktopInteraction(ref, interactionOptions)

  let background: string
  let textColor: string
  let borderColor: string
  if (variant === 'primary' || active) {
    if (pressed) {
      background = theme.accentPressed
    } else if (hovered) {
      background = theme.accentHover
    } else {
      background = theme.accent
    }
    textColor = theme.accentText
    borderColor = background
  } else if (variant === 'danger') {
    background = pressed ? theme.danger : hovered ? theme.dangerSoft : theme.cardBg
    textColor = pressed ? '#ffffff' : theme.danger
    borderColor = theme.danger
  } else if (variant === 'subtle') {
    background = pressed ? theme.pressedBg : hovered ? theme.hoverBg : 'transparent'
    textColor = theme.textPrimary
    borderColor = focused ? theme.accent : 'transparent'
  } else {
    background = pressed ? theme.pressedBg : hovered ? theme.hoverBg : theme.cardBg
    textColor = theme.textPrimary
    borderColor = focused ? theme.accent : theme.cardBorder
  }

  return (
    <View
      ref={ref}
      style={{
        background: background,
        cornerRadius: 8,
        borderColor: borderColor,
      }}
      layout={{
        paddingVertical: compact ? 6 : 8,
        paddingHorizontal: compact ? 11 : 14,
        borderWidth: 1,
        justifyContent: 'center',
        alignItems: 'center',
      }}
      gestureRecognizers={tapGestures}
    >
      <Text fontSize={compact ? 12 : 13} fontWeight="medium" color={textColor}>
        {label}
      </Text>
    </View>
  )
}

export function SidebarNavItem({
  title,
  symbol,
  shortcut,
  active,
  theme,
  onSelect,
}: {
  title: string
  symbol: string
  shortcut: string
  active: boolean
  theme: DemoTheme
  onSelect: () => void
}) {
  const ref = useRef<ViewRef | null>(null)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const iconImage = useMemo(() => ImageFactory.loadFromSymbol(symbol), [symbol])

  const tapGestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      onSelect()
    }
    return [tap]
  }, [onSelect])

  const interactionOptions = useMemo<DesktopInteractionOptions>(
    () => ({
      cursor: 'pointer',
      focusable: true,
      showsFocusRing: true,
      onHoverChange: (isHovered: boolean) => {
        setHovered(isHovered)
      },
      onFocusChange: (isFocused: boolean) => {
        setFocused(isFocused)
      },
      onKeyDown: (event: { key: string }) => {
        if (event.key === 'Enter' || event.key === ' ') {
          onSelect()
          return true
        }
        return false
      },
    }),
    [onSelect],
  )
  useDesktopInteraction(ref, interactionOptions)

  let background: string
  if (active) {
    background = theme.activeSidebarBg
  } else if (hovered) {
    background = theme.hoverBg
  } else {
    background = 'transparent'
  }

  const labelColor = active ? theme.activeSidebarText : theme.textPrimary
  const iconTint = active ? theme.activeSidebarText : theme.textSecondary

  return (
    <View
      ref={ref}
      style={{
        background: background,
        cornerRadius: 8,
        borderColor: focused ? theme.accent : 'transparent',
      }}
      layout={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderWidth: 1,
      }}
      gestureRecognizers={tapGestures}
    >
      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
        <Image
          image={iconImage}
          resizeMode="contain"
          style={{ tintColor: iconTint }}
          layout={{ width: 16, height: 16 }}
        />
        <Text fontSize={13} fontWeight={active ? 'semibold' : 'medium'} color={labelColor}>
          {title}
        </Text>
      </View>
      <Text fontSize={11} fontWeight="medium" color={theme.textTertiary}>
        {shortcut}
      </Text>
    </View>
  )
}

export function Card({
  theme,
  children,
  padding = 16,
  gap = 12,
  flex,
}: {
  theme: DemoTheme
  children: ReactNode
  padding?: number
  gap?: number
  flex?: number
}) {
  return (
    <View
      style={{
        background: theme.cardBg,
        cornerRadius: 12,
        borderColor: theme.cardBorder,
      }}
      layout={{
        flex: flex,
        padding: padding,
        gap: gap,
        borderWidth: 1,
      }}
    >
      {children}
    </View>
  )
}

export function SectionHeading({
  title,
  subtitle,
  theme,
  rightSlot,
}: {
  title: string
  subtitle?: string
  theme: DemoTheme
  rightSlot?: ReactNode
}) {
  return (
    <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
      <View layout={{ gap: 2, flex: 1 }}>
        <Text fontSize={20} fontWeight="bold" color={theme.textPrimary}>
          {title}
        </Text>
        {subtitle !== undefined ? (
          <Text fontSize={12} color={theme.textSecondary}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {rightSlot}
    </View>
  )
}

export function MetricTile({
  label,
  value,
  detail,
  theme,
  accentColor,
}: {
  label: string
  value: string
  detail?: string
  theme: DemoTheme
  accentColor?: string
}) {
  return (
    <View
      style={{
        background: theme.subtleBg,
        cornerRadius: 10,
        borderColor: theme.cardBorder,
      }}
      layout={{ flex: 1, paddingVertical: 10, paddingHorizontal: 12, gap: 3, borderWidth: 1 }}
    >
      <Text fontSize={11} fontWeight="medium" color={theme.textSecondary}>
        {label}
      </Text>
      <Text fontSize={18} fontWeight="bold" color={accentColor ?? theme.textPrimary}>
        {value}
      </Text>
      {detail !== undefined ? (
        <Text fontSize={11} color={theme.textTertiary}>
          {detail}
        </Text>
      ) : null}
    </View>
  )
}
