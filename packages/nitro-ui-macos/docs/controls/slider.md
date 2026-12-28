# Slider

A native horizontal `NSSlider` for choosing a value in a range, with optional tick marks.

Use a slider when the exact value matters less than its position in a range, such as volume, zoom, or quality. For exact numbers, pair it with a text field or use a [`Stepper`](stepper.md).

## Example

```tsx
import { useState } from 'react'
import { Slider } from 'nitro-ui-desktop'
import { Text, View } from 'nitro-ui-renderer'

export function TextSizeSetting() {
  const [size, setSize] = useState(15)

  return (
    <View layout={{ gap: 6 }}>
      <Text>{`Text size: ${size} pt`}</Text>
      <Slider
        value={size}
        min={11}
        max={23}
        tickMarks={7}
        allowsTickMarkValuesOnly
        onValueChange={setSize}
        layout={{ width: 240 }}
        accessibilityLabel="Text size"
      />
    </View>
  )
}
```

`value` is controlled. The slider calls `onValueChange` with the proposed value; if you don't update `value`, the knob goes back. Values outside `min` and `max` are clamped when they're shown.

## Continuous and final updates

With `continuous` (the default), `onValueChange` runs repeatedly while the knob is dragged. Set `continuous={false}` to get a single call when the person lets go, which suits expensive work such as re-rendering a large document.

## Tick marks

`tickMarks` draws that many evenly spaced marks below the track, including both ends. With `allowsTickMarkValuesOnly`, the knob snaps to the marks, so a slider from 11 to 23 with 7 marks only allows 11, 13, 15, and so on.

Without snapping, values are fractional. Round them in your handler if you need whole numbers:

```tsx
<Slider value={zoom} min={25} max={400} onValueChange={(next) => setZoom(Math.round(next))} />
```

`tintColor` colors the filled part of the track.

## Props

```ts
interface SliderProps extends Omit<SharedViewProps, 'children'> {
  value: number
  min?: number
  max?: number
  tickMarks?: number
  allowsTickMarkValuesOnly?: boolean
  continuous?: boolean
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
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
| `tickMarks` | `number` | `0` | Number of tick marks. `0` draws none. |
| `allowsTickMarkValuesOnly` | `boolean` | `false` | Snap to the tick marks. |
| `continuous` | `boolean` | `true` | Report values while dragging, or only when released. |
| `disabled` | `boolean` | `false` | Dims the slider and ignores input. |
| `size` | `ControlSize` | `'regular'` | Control size. |
| `tintColor` | `ColorValue` | System accent | Color of the filled track. |
| `tooltip` | `string` | None | Tooltip text. |
| `accessibilityLabel` | `string` | None | Screen reader label. |
| `onValueChange` | `(value: number) => void` | None | Called with the proposed value. |

The slider is at least 140 points wide. Set `layout.width` to make it wider. See [Common props](index.md#common-props).
