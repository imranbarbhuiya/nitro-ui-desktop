import { useEffect, useMemo, useRef } from 'react'
import { Button, isDesktopSupported } from 'nitro-ui-desktop'
import { isLiquidGlassSupported, LiquidGlassView } from 'nitro-ui-glass'
import { TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'
import type { AppTheme } from './theme'

interface ActionButtonProps {
  title: string
  onPress: () => void
  theme: AppTheme
  emphasis?: 'primary' | 'secondary'
  symbolName?: string
}

export function ActionButton({
  title,
  onPress,
  theme,
  emphasis = 'secondary',
  symbolName,
}: ActionButtonProps) {
  const onPressRef = useRef(onPress)
  useEffect(() => {
    onPressRef.current = onPress
  }, [onPress])

  const tapGestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      onPressRef.current()
    }
    return [tap]
  }, [])

  if (isDesktopSupported()) {
    return (
      <Button
        title={title}
        symbolName={symbolName}
        variant={emphasis === 'primary' ? 'default' : 'push'}
        onPress={onPress}
      />
    )
  }

  const isPrimary = emphasis === 'primary'
  const labelColor = isPrimary ? theme.accentText : theme.text

  if (!isPrimary && isLiquidGlassSupported) {
    return (
      <LiquidGlassView
        interactive
        effect="regular"
        style={{ cornerRadius: 18 }}
        layout={{ paddingVertical: 11, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' }}
        gestureRecognizers={tapGestures}
      >
        <Text fontSize={15} fontWeight="semibold" color={labelColor}>
          {title}
        </Text>
      </LiquidGlassView>
    )
  }

  return (
    <View
      style={{
        background: isPrimary ? theme.accent : theme.subtle,
        cornerRadius: 18,
      }}
      layout={{ paddingVertical: 11, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' }}
      gestureRecognizers={tapGestures}
    >
      <Text fontSize={15} fontWeight="semibold" color={labelColor}>
        {title}
      </Text>
    </View>
  )
}
