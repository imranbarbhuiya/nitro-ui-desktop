import { Text, View, type TapGestureRecognizer } from 'nitro-ui-renderer'

/** A colored button with a white label. */
export function TextButton({
  label,
  color,
  gestures,
  size = 'regular',
}: {
  label: string
  color: string
  gestures: TapGestureRecognizer[]
  size?: 'regular' | 'large'
}) {
  const large = size === 'large'
  return (
    <View
      style={{ background: color, cornerRadius: 8 }}
      layout={{ paddingVertical: 8, paddingHorizontal: large ? 14 : 12 }}
      gestureRecognizers={gestures}
    >
      <Text fontSize={large ? 13 : 12} fontWeight="semibold" color="#ffffff">
        {label}
      </Text>
    </View>
  )
}
