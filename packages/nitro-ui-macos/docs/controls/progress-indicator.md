# ProgressIndicator

A native progress indicator (`NSProgressIndicator` on macOS), shown as a bar or a spinner, for work that takes a while.

Use a bar when you know how far along the work is, and an indeterminate spinner or bar when you don't.

## Example

```tsx
import { ProgressIndicator } from 'nitro-ui-desktop'
import { Text, View } from 'nitro-ui-renderer'

export function ExportProgress({ exported, total }: { exported: number; total: number }) {
  return (
    <View layout={{ gap: 6 }}>
      <Text>{`Exporting ${exported} of ${total} notes`}</Text>
      <ProgressIndicator value={exported} min={0} max={total} layout={{ width: 280 }} />
    </View>
  )
}
```

`value` is clamped between `min` and `max`. The indicator is display-only; it has no callbacks and no `disabled` prop.

## Indeterminate progress

Set `indeterminate` when you can't measure progress. The bar or spinner animates on its own while it's in a window:

```tsx
<ProgressIndicator variant="spinner" indeterminate size="small" accessibilityLabel="Loading" />
<ProgressIndicator indeterminate layout={{ width: 200 }} />
```

A spinner that isn't indeterminate fills in a circle as `value` grows.

The indicator always uses the system accent color. It has no `tintColor` prop.

## Props

```ts
interface ProgressIndicatorProps extends Omit<SharedViewProps, 'children'> {
  variant?: ProgressVariant
  indeterminate?: boolean
  value?: number
  min?: number
  max?: number
  size?: ControlSize
  tooltip?: string
  accessibilityLabel?: string
}
```

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `variant` | `ProgressVariant` | `'bar'` | `'bar'` or `'spinner'`. |
| `indeterminate` | `boolean` | `false` | Animate without showing a value. |
| `value` | `number` | `0` | Current progress. |
| `min` | `number` | `0` | Value at the start. |
| `max` | `number` | `100` | Value when finished. |
| `size` | `ControlSize` | `'regular'` | Control size. Use `'small'` for spinners inside text-sized rows. |
| `tooltip` | `string` | None | Tooltip text. |
| `accessibilityLabel` | `string` | None | Screen reader label. |

```ts
type ProgressVariant = 'bar' | 'spinner'
```

A bar is at least 160 points wide. See [Common props](index.md#common-props).
