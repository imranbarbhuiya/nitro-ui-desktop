# Stepper

A native `NSStepper`: a pair of up and down arrows that change a number by a fixed step.

A stepper has no text of its own. Show the value next to it, usually in a `Text` or a text field.

## Example

```tsx
import { useState } from 'react'
import { Stepper } from 'nitro-ui-desktop'
import { Text, View } from 'nitro-ui-renderer'

export function CopiesSetting() {
  const [copies, setCopies] = useState(1)

  return (
    <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Text>{`Copies: ${copies}`}</Text>
      <Stepper value={copies} min={1} max={99} onValueChange={setCopies} accessibilityLabel="Copies" />
    </View>
  )
}
```

`value` is controlled. Each click calls `onValueChange` with the value plus or minus `step`; if you don't update `value`, the stepper keeps the old one. Values outside `min` and `max` are clamped when they're shown.

## Step, wrapping, and repeat

- `step` sets how much each click changes the value. Use `0.5` or `0.1` for fractional steps.
- `wraps` makes the value wrap around: stepping up from `max` goes to `min`, and down from `min` goes to `max`.
- `autorepeat` (default `true`) keeps stepping while an arrow is held down.

```tsx
<Stepper value={minutes} min={0} max={55} step={5} wraps onValueChange={setMinutes} />
```

## Props

```ts
interface StepperProps extends Omit<SharedViewProps, 'children'> {
  value: number
  min?: number
  max?: number
  step?: number
  wraps?: boolean
  autorepeat?: boolean
  disabled?: boolean
  size?: ControlSize
  tooltip?: string
  accessibilityLabel?: string
  onValueChange?: (value: number) => void
}
```

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `value` | `number` | Required | Current value. |
| `min` | `number` | `0` | Lowest value. |
| `max` | `number` | `100` | Highest value. |
| `step` | `number` | `1` | Amount each click adds or removes. |
| `wraps` | `boolean` | `false` | Wrap around between `max` and `min`. |
| `autorepeat` | `boolean` | `true` | Keep stepping while an arrow is held. |
| `disabled` | `boolean` | `false` | Dims the stepper and ignores clicks. |
| `size` | `ControlSize` | `'regular'` | Control size. |
| `tooltip` | `string` | None | Tooltip text. |
| `accessibilityLabel` | `string` | None | VoiceOver label. Set it, since the stepper has no visible text. |
| `onValueChange` | `(value: number) => void` | None | Called with the proposed value. |

`Stepper` has no `tintColor`. See [Common props](index.md#common-props).
