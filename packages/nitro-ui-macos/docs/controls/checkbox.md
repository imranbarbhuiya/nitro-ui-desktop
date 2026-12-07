# Checkbox

A native checkbox (`NSButton` with the checkbox type) with a label and an optional mixed state.

Use a checkbox for an option in a form or a settings list, and for a "select all" box that shows when only some items are selected.

## Example

```tsx
import { useState } from 'react'
import { Checkbox } from 'nitro-ui-desktop'
import { View } from 'nitro-ui-renderer'

export function ExportOptions() {
  const [images, setImages] = useState(true)
  const [comments, setComments] = useState(false)

  return (
    <View layout={{ gap: 6 }}>
      <Checkbox label="Include images" checked={images} onChange={setImages} />
      <Checkbox label="Include comments" checked={comments} onChange={setComments} />
    </View>
  )
}
```

`checked` is controlled. A click calls `onChange` with the proposed value; if you don't update `checked`, the box goes back. Clicking the label toggles the box too.

## Mixed state

Set `mixed` to show a dash instead of a check, such as for a box that selects a group whose items are partly selected. While `mixed` is `true`, the box shows the dash whatever `checked` is.

```tsx
const selectedCount = notes.filter((note) => note.selected).length
const allSelected = selectedCount === notes.length

<Checkbox
  label="Select all"
  checked={allSelected}
  mixed={selectedCount > 0 && !allSelected}
  onChange={(checked) => selectAll(checked)}
/>
```

When someone clicks a mixed box, `onChange` receives whether the box would be checked next. Decide the new state in your handler, then derive `mixed` and `checked` from it, as above.

`tintColor` colors the check mark.

## Props

```ts
interface CheckboxProps extends Omit<SharedViewProps, 'children'> {
  label: string
  checked: boolean
  mixed?: boolean
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onChange?: (checked: boolean) => void
}
```

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `label` | `string` | Required | Text next to the box. Pass `''` for a box without a label, and set `accessibilityLabel`. |
| `checked` | `boolean` | Required | Whether the box is checked. |
| `mixed` | `boolean` | `false` | Show the mixed state. |
| `disabled` | `boolean` | `false` | Dims the checkbox and ignores clicks. |
| `size` | `ControlSize` | `'regular'` | Control size. |
| `tintColor` | `ColorValue` | System accent | Check mark color. |
| `tooltip` | `string` | None | Tooltip text. |
| `accessibilityLabel` | `string` | None | VoiceOver label. Defaults to the label text. |
| `onChange` | `(checked: boolean) => void` | None | Called with the proposed value. |

See [Common props](index.md#common-props).
