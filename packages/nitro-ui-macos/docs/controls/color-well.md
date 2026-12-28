# ColorWell

A native color button (`NSColorWell` on macOS) that shows a color and opens the system color picker to change it.

Use it for any color setting: a highlight color, a label color, or a theme accent.

## Example

```tsx
import { useState } from 'react'
import { ColorWell } from 'nitro-ui-desktop'
import { Text, View } from 'nitro-ui-renderer'

export function HighlightColorSetting() {
  const [color, setColor] = useState('#ffd60aff')

  return (
    <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text>Highlight</Text>
      <ColorWell color={color} onColorChange={(_rgba, hex) => setColor(hex)} accessibilityLabel="Highlight color" />
    </View>
  )
}
```

`color` is controlled and takes any NitroUI color: a `0xRRGGBBAA` number or a CSS color string such as `'#ffd60a'` or `'rgb(255, 214, 10)'`. A string that isn't a color throws `Invalid color "<value>".` `onColorChange` receives the proposed color twice, as a packed `0xRRGGBBAA` number and as a lowercase `#rrggbbaa` string. If you don't update `color`, the well goes back.

## Styles

| `wellStyle` | Looks like |
| --- | --- |
| `'minimal'` | A small swatch that opens a color popover. The default. |
| `'default'` | A bordered swatch that opens the Colors panel. |
| `'expanded'` | A swatch with a separate button for the Colors panel. |

## Transparency

`supportsAlpha` (default `true`) lets people choose an opacity in the color picker. It takes effect on macOS 14 and newer; on macOS 13 the picker follows the system default.

## On Windows

Every style opens WinUI's color picker in a flyout at the button. `'expanded'` adds an arrow, and `'default'` and `'minimal'` look the same.

## Props

```ts
interface ColorWellProps extends Omit<SharedViewProps, 'children'> {
  color: ColorValue
  supportsAlpha?: boolean
  wellStyle?: ColorWellStyle
  disabled?: boolean
  size?: ControlSize
  tooltip?: string
  accessibilityLabel?: string
  onColorChange?: (rgba: number, hex: string) => void
}
```

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `color` | `ColorValue` | Required | Current color. |
| `supportsAlpha` | `boolean` | `true` | Allow choosing opacity. macOS 14 and newer. |
| `wellStyle` | `ColorWellStyle` | `'minimal'` | See [Styles](#styles). |
| `disabled` | `boolean` | `false` | Dims the well and ignores clicks. |
| `size` | `ControlSize` | `'regular'` | Control size. |
| `tooltip` | `string` | None | Tooltip text. |
| `accessibilityLabel` | `string` | None | Screen reader label. |
| `onColorChange` | `(rgba: number, hex: string) => void` | None | Called with the proposed color. |

```ts
type ColorWellStyle = 'default' | 'minimal' | 'expanded'
```

`ColorWell` has no `tintColor`. See [Common props](index.md#common-props).
