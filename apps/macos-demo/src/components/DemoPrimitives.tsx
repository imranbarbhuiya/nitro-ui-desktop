import type { ReactNode } from 'react'
import { Text, View } from 'nitro-ui-renderer'
import type { DemoTheme } from '../theme'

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
    <View
      layout={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 16,
      }}
    >
      <View layout={{ flex: 1, gap: 3 }}>
        <Text fontSize={20} fontWeight="bold" color={theme.textPrimary}>
          {title}
        </Text>
        {subtitle !== undefined && subtitle !== '' ? (
          <Text fontSize={12} color={theme.textSecondary}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {rightSlot !== undefined ? (
        <View layout={{ flexShrink: 0 }}>{rightSlot}</View>
      ) : null}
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
        boxShadow: [
          {
            offsetX: 0,
            offsetY: 1,
            blurRadius: 4,
            spreadDistance: 0,
            color: theme.isDark ? '#00000044' : '#0f172a0d',
          },
        ],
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
        background: theme.cardBg,
        cornerRadius: 10,
        borderColor: theme.cardBorder,
      }}
      layout={{
        flex: 1,
        paddingVertical: 11,
        paddingHorizontal: 14,
        gap: 3,
        borderWidth: 1,
      }}
    >
      <Text fontSize={11} fontWeight="medium" color={theme.textTertiary}>
        {label}
      </Text>
      <Text
        fontSize={18}
        fontWeight="bold"
        color={accentColor ?? theme.textPrimary}
        numberOfLines={1}
      >
        {value}
      </Text>
      {detail !== undefined ? (
        <Text fontSize={11} color={theme.textSecondary} numberOfLines={1}>
          {detail}
        </Text>
      ) : null}
    </View>
  )
}
