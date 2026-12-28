# PopUpButton

A native button (`NSPopUpButton` on macOS) that shows the chosen option and opens a menu of the others, or works as a pull-down menu of actions.

Use a pop-up button to choose one option from a list that's too long for a [`RadioGroup`](radio-group.md) or a [`SegmentedControl`](segmented-control.md). Use the pull-down style for a button that opens a menu of commands.

## Choose an option

```tsx
import { useState } from 'react'
import { PopUpButton } from 'nitro-ui-desktop'

export function SortPicker() {
  const [sort, setSort] = useState('modified')

  return (
    <PopUpButton
      options={[
        { id: 'modified', label: 'Date Modified' },
        { id: 'created', label: 'Date Created' },
        { id: 'title', label: 'Title' },
        { id: 'separator', label: '', isSeparator: true },
        { id: 'manual', label: 'Manual', symbolName: 'hand.draw' },
      ]}
      selectedId={sort}
      onSelect={(id) => setSort(id)}
      accessibilityLabel="Sort by"
    />
  )
}
```

`selectedId` is controlled. Choosing an item calls `onSelect` with its `id` and its position in `options`; if you don't update `selectedId`, the button goes back to the previous choice. With no `selectedId`, or one that matches no item, the button shows no choice; clearing `selectedId` clears the shown choice.

Separators take a position in `options` too, so count them when you use the index. Give each separator a unique `id`.

## Pull-down menu

With `pullsDown`, the button always shows `placeholder` as its title and opens a menu of actions. The item matching `selectedId`, if any, shows a checkmark.

```tsx
<PopUpButton
  pullsDown
  placeholder="Share"
  options={[
    { id: 'copy-link', label: 'Copy Link', symbolName: 'link' },
    { id: 'email', label: 'Email', symbolName: 'envelope' },
    { id: 'export', label: 'Export as PDF', symbolName: 'doc.richtext' },
  ]}
  onSelect={(id) => share(id)}
/>
```

`placeholder` is only used with `pullsDown`.

`tintColor` sets the button's bezel color.

## On Windows

Choosing the option that is already selected calls `onSelect` on macOS, but not on Windows.

## Props

```ts
interface PopUpButtonProps extends Omit<SharedViewProps, 'children'> {
  options: SelectOption[]
  selectedId?: string
  placeholder?: string
  pullsDown?: boolean
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onSelect?: (id: string, index: number) => void
}
```

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `options` | `SelectOption[]` | Required | The menu items, in order. |
| `selectedId` | `string` | None | `id` of the chosen item. |
| `placeholder` | `string` | `'Actions'` | Title of a pull-down menu. |
| `pullsDown` | `boolean` | `false` | Work as a pull-down menu of actions. |
| `disabled` | `boolean` | `false` | Dims the button and ignores clicks. |
| `size` | `ControlSize` | `'regular'` | Control size. |
| `tintColor` | `ColorValue` | None | Bezel color. |
| `tooltip` | `string` | None | Tooltip text. |
| `accessibilityLabel` | `string` | None | Screen reader label. |
| `onSelect` | `(id: string, index: number) => void` | None | Called with the chosen item's `id` and position in `options`. |

```ts
type SelectOption = {
  id: string
  label: string
  symbolName?: string
  disabled?: boolean
  isSeparator?: boolean
}
```

| Field | Type | Description |
| --- | --- | --- |
| `id` | `string` | Passed to `onSelect`. |
| `label` | `string` | Item text. Use `''` for separators. |
| `symbolName` | `string` | SF Symbol shown before the text. |
| `disabled` | `boolean` | Shows the item dimmed and stops it from being chosen. |
| `isSeparator` | `boolean` | Draw a separator line instead of an item. |

The same `SelectOption` type describes the items of a `'menu'` item in [`WindowToolbar`](window-toolbar.md). See [Common props](index.md#common-props).
