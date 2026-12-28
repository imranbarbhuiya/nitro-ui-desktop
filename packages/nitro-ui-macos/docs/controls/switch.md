# Switch

A native `NSSwitch` that turns a setting on or off.

Use a switch for settings that take effect right away, such as in a settings window. For options inside a form that you apply later, use a [`Checkbox`](checkbox.md).

## Example

```tsx
import { useState } from 'react'
import { Switch } from 'nitro-ui-desktop'
import { Text, View } from 'nitro-ui-renderer'

export function SyncSetting() {
  const [sync, setSync] = useState(true)

  return (
    <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: 320 }}>
      <Text>Sync notes with iCloud</Text>
      <Switch value={sync} onValueChange={setSync} accessibilityLabel="Sync notes with iCloud" />
    </View>
  )
}
```

`value` is controlled. A click calls `onValueChange` with the new value; if you don't update `value`, the switch moves back.

The switch has no label of its own. Put a `Text` next to it, and set `accessibilityLabel` to the same words so VoiceOver names it.

A switch always uses the system accent color. It has no `tintColor` prop.

## Props

```ts
interface SwitchProps extends Omit<SharedViewProps, 'children'> {
  value: boolean
  disabled?: boolean
  size?: ControlSize
  tooltip?: string
  accessibilityLabel?: string
  onValueChange?: (value: boolean) => void
}
```

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `value` | `boolean` | Required | Whether the switch is on. |
| `disabled` | `boolean` | `false` | Dims the switch and ignores clicks. |
| `size` | `ControlSize` | `'regular'` | Control size. |
| `tooltip` | `string` | None | Tooltip text. |
| `accessibilityLabel` | `string` | None | Screen reader label. |
| `onValueChange` | `(value: boolean) => void` | None | Called with the proposed value. |

See [Common props](index.md#common-props).
