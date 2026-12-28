# SegmentedControl

A native segmented control (`NSSegmentedControl` on macOS) for choosing one option, several options, or running an action from a row of segments.

Use it to switch views, such as list and grid, or to toggle formatting options. For more than about five choices, use a [`PopUpButton`](pop-up-button.md).

## Choose one

```tsx
import { useState } from 'react'
import { SegmentedControl } from 'nitro-ui-desktop'

export function ViewModePicker() {
  const [index, setIndex] = useState(0)

  return (
    <SegmentedControl
      segments={[
        { id: 'list', symbolName: 'list.bullet', tooltip: 'List' },
        { id: 'grid', symbolName: 'square.grid.2x2', tooltip: 'Grid' },
        { id: 'map', symbolName: 'map', tooltip: 'Map' },
      ]}
      selectedIndex={index}
      onSelect={(nextIndex) => setIndex(nextIndex)}
      accessibilityLabel="View mode"
    />
  )
}
```

`selectedIndex` is controlled. `onSelect` receives the clicked segment's index and `id`; update `selectedIndex` to accept it. `-1` (the default) selects nothing.

## Choose several

With `trackingMode="selectAny"`, each segment toggles on its own. Pass the selected positions in `selectedIndices` and update them in `onSelectedIndicesChange`:

```tsx
const [styles, setStyles] = useState<number[]>([])

<SegmentedControl
  trackingMode="selectAny"
  segments={[
    { id: 'bold', symbolName: 'bold' },
    { id: 'italic', symbolName: 'italic' },
    { id: 'underline', symbolName: 'underline' },
  ]}
  selectedIndices={styles}
  onSelectedIndicesChange={setStyles}
/>
```

`onSelect` is also called, with the segment that was clicked.

## Actions

With `trackingMode="momentary"`, segments act like a row of buttons: they highlight while pressed and never stay selected. Use `onSelect` to run the action:

```tsx
<SegmentedControl
  trackingMode="momentary"
  segments={[
    { id: 'back', symbolName: 'chevron.left' },
    { id: 'forward', symbolName: 'chevron.right' },
  ]}
  onSelect={(_, id) => (id === 'back' ? goBack() : goForward())}
/>
```

## Segments

Each segment has an `id` and a `label`, a `symbolName`, or both. `width` fixes a segment's width in points; leave it out to size the segment to its content. A `disabled` segment can't be chosen.

`tintColor` sets the color of selected segments.

## Props

```ts
interface SegmentedControlProps extends Omit<SharedViewProps, 'children'> {
  segments: SegmentedSegment[]
  selectedIndex?: number
  selectedIndices?: number[]
  trackingMode?: SegmentedTrackingMode
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onSelect?: (index: number, segmentId: string) => void
  onSelectedIndicesChange?: (indices: number[]) => void
}
```

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `segments` | `SegmentedSegment[]` | Required | The segments, from left to right. |
| `selectedIndex` | `number` | `-1` | Selected segment for `'selectOne'`. |
| `selectedIndices` | `number[]` | `[]` | Selected segments for `'selectAny'`. |
| `trackingMode` | `SegmentedTrackingMode` | `'selectOne'` | How segments select. |
| `disabled` | `boolean` | `false` | Disables the whole control. |
| `size` | `ControlSize` | `'regular'` | Control size. |
| `tintColor` | `ColorValue` | System accent | Color of selected segments. |
| `tooltip` | `string` | None | Tooltip for the whole control. |
| `accessibilityLabel` | `string` | None | Screen reader label. |
| `onSelect` | `(index, segmentId) => void` | None | Called when a segment is clicked. |
| `onSelectedIndicesChange` | `(indices) => void` | None | Called with the proposed selection in `'selectAny'` mode. |

```ts
type SegmentedSegment = {
  id: string
  label?: string
  symbolName?: string
  tooltip?: string
  disabled?: boolean
  width?: number
}
```

| Field | Type | Description |
| --- | --- | --- |
| `id` | `string` | Passed to `onSelect`. |
| `label` | `string` | Segment text. |
| `symbolName` | `string` | SF Symbol shown in the segment. |
| `tooltip` | `string` | Tooltip for the segment. |
| `disabled` | `boolean` | Disables the segment. |
| `width` | `number` | Fixed width in points. |

```ts
type SegmentedTrackingMode = 'selectOne' | 'selectAny' | 'momentary'
```

See [Common props](index.md#common-props).
