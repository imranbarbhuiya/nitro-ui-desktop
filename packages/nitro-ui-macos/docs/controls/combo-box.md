# ComboBox

A native combo box (`NSComboBox` on macOS): a text field with a list of suggestions people can pick from or type over.

Use a combo box when people usually choose from a known list but may enter something else, such as a tag, a font size, or a status.

## Example

```tsx
import { useState } from 'react'
import { ComboBox } from 'nitro-ui-desktop'

export function TagField({ tags, onCommit }: { tags: string[]; onCommit: (tag: string) => void }) {
  const [tag, setTag] = useState('')

  return (
    <ComboBox
      items={tags}
      value={tag}
      placeholder="Add a tag"
      onValueChange={setTag}
      onSubmit={(value) => {
        if (value.trim() !== '') onCommit(value.trim())
        setTag('')
      }}
      layout={{ width: 220 }}
    />
  )
}
```

`value` is controlled. Typing and choosing from the list both call `onValueChange` with the proposed text. The field keeps what the person types while they edit, so the caret and input-method composition aren't disturbed; text you never accept is reverted when editing ends. See [Controlled values](index.md#controlled-values).

`onSubmit` runs when editing ends: when the person presses Return or Tab, or the field loses focus. It receives the field's value.

## Completion and editing

- `completes` (default `true`) fills in the rest of a matching item as the person types.
- `editable={false}` stops typing, so people can only choose from the list. Use a [`PopUpButton`](pop-up-button.md) instead when nothing can be typed; it looks more familiar for that.

## Props

```ts
interface ComboBoxProps extends Omit<SharedViewProps, 'children'> {
  items: string[]
  value: string
  placeholder?: string
  completes?: boolean
  editable?: boolean
  disabled?: boolean
  size?: ControlSize
  tooltip?: string
  accessibilityLabel?: string
  onValueChange?: (value: string) => void
  onSubmit?: (value: string) => void
}
```

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `items` | `string[]` | Required | Suggestions in the list. |
| `value` | `string` | Required | Text in the field. |
| `placeholder` | `string` | None | Gray text shown when the field is empty. |
| `completes` | `boolean` | `true` | Complete matching items while typing. |
| `editable` | `boolean` | `true` | Allow typing. |
| `disabled` | `boolean` | `false` | Dims the field and ignores input. |
| `size` | `ControlSize` | `'regular'` | Control size. |
| `tooltip` | `string` | None | Tooltip text. |
| `accessibilityLabel` | `string` | None | Screen reader label. |
| `onValueChange` | `(value: string) => void` | None | Called with the proposed text. |
| `onSubmit` | `(value: string) => void` | None | Called when editing ends. |

The field is at least 160 points wide. `ComboBox` has no `tintColor`. See [Common props](index.md#common-props).
