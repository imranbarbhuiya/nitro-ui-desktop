# RadioGroup

A group of native radio buttons (`NSButton` radio buttons in an `NSStackView`) for choosing exactly one of a few options.

Use radio buttons when there are two to five options and people benefit from seeing all of them at once. For more options, use a [`PopUpButton`](pop-up-button.md).

## Example

```tsx
import { useState } from 'react'
import { RadioGroup } from 'nitro-ui-desktop'

export function AppearancePicker() {
  const [appearance, setAppearance] = useState('auto')

  return (
    <RadioGroup
      options={[
        { id: 'auto', label: 'Match system' },
        { id: 'light', label: 'Light' },
        { id: 'dark', label: 'Dark' },
      ]}
      selectedId={appearance}
      onSelect={setAppearance}
      accessibilityLabel="Appearance"
    />
  )
}
```

`selectedId` is controlled. A click calls `onSelect` with the option's `id`, including when it's already selected; if you don't update `selectedId`, the selection goes back. When `selectedId` matches no option, nothing is selected.

## Layout

The buttons stack vertically with 6 points between them. Set `orientation="horizontal"` to put them in a row, and `spacing` to change the gap:

```tsx
<RadioGroup
  orientation="horizontal"
  spacing={16}
  options={[
    { id: 'pt', label: 'Points' },
    { id: 'px', label: 'Pixels' },
  ]}
  selectedId={unit}
  onSelect={setUnit}
/>
```

`disabled` on an option disables only that button. `tintColor` colors the selected button.

## Props

```ts
interface RadioGroupProps extends Omit<SharedViewProps, 'children'> {
  options: RadioOption[]
  selectedId?: string
  orientation?: RadioOrientation
  spacing?: number
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onSelect?: (id: string) => void
}
```

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `options` | `RadioOption[]` | Required | The buttons, in order. |
| `selectedId` | `string` | None | `id` of the selected option. |
| `orientation` | `RadioOrientation` | `'vertical'` | Stack direction. |
| `spacing` | `number` | `6` | Gap between buttons, in points. Negative values count as `0`. |
| `disabled` | `boolean` | `false` | Disables every button. |
| `size` | `ControlSize` | `'regular'` | Control size. |
| `tintColor` | `ColorValue` | System accent | Color of the selected button. |
| `tooltip` | `string` | None | Tooltip text. |
| `accessibilityLabel` | `string` | None | VoiceOver label for the group. |
| `onSelect` | `(id: string) => void` | None | Called with the clicked option's `id`. |

```ts
type RadioOption = {
  id: string
  label: string
  disabled?: boolean
}

type RadioOrientation = 'vertical' | 'horizontal'
```

See [Common props](index.md#common-props).
