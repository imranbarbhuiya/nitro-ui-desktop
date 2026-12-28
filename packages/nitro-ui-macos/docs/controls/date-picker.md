# DatePicker

A native date picker (`NSDatePicker` on macOS) for dates, times, or both, as a compact field or a calendar and clock.

Values are Unix timestamps in milliseconds, the same numbers `Date.now()` and `date.getTime()` return.

## Example

```tsx
import { useState } from 'react'
import { DatePicker } from 'nitro-ui-desktop'

export function ReminderTime() {
  const [remindAt, setRemindAt] = useState(() => Date.now() + 60 * 60 * 1000)

  return (
    <DatePicker
      mode="dateAndTime"
      timestampMs={remindAt}
      minTimestampMs={Date.now()}
      onValueChange={setRemindAt}
      accessibilityLabel="Reminder time"
    />
  )
}
```

`timestampMs` is controlled. Each change calls `onValueChange` with the proposed timestamp, rounded to the millisecond; if you don't update `timestampMs`, the picker goes back. Convert with `new Date(timestampMs)` when you need a `Date`.

The picker shows dates and times in the person's time zone and locale.

## Modes and styles

| `mode` | Edits |
| --- | --- |
| `'date'` | Year, month, and day. The default. |
| `'time'` | Hours and minutes. |
| `'dateAndTime'` | Both. |

| `pickerStyle` | Looks like |
| --- | --- |
| `'field'` | A text field with a stepper. The default. |
| `'graphical'` | A calendar, and a clock face when the mode includes time. |

```tsx
<DatePicker mode="date" pickerStyle="graphical" timestampMs={day} onValueChange={setDay} />
```

## Limits

`minTimestampMs` and `maxTimestampMs` limit the dates people can choose. Leave them out for no limit.

`tintColor` sets the text color of the field style.

## On Windows

The field style is a button that opens a calendar, with hours and minutes beside it that open a time picker. The graphical style shows the calendar, and the same time field under it when the mode includes time.

## Props

```ts
interface DatePickerProps extends Omit<SharedViewProps, 'children'> {
  timestampMs: number
  minTimestampMs?: number
  maxTimestampMs?: number
  mode?: DatePickerMode
  pickerStyle?: DatePickerStyle
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onValueChange?: (timestampMs: number) => void
}
```

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `timestampMs` | `number` | Required | Selected date and time, in Unix epoch milliseconds. |
| `minTimestampMs` | `number` | None | Earliest date that can be chosen. |
| `maxTimestampMs` | `number` | None | Latest date that can be chosen. |
| `mode` | `DatePickerMode` | `'date'` | Which parts can be edited. |
| `pickerStyle` | `DatePickerStyle` | `'field'` | Field or calendar. |
| `disabled` | `boolean` | `false` | Dims the picker and ignores input. |
| `size` | `ControlSize` | `'regular'` | Control size. |
| `tintColor` | `ColorValue` | System text color | Text color. |
| `tooltip` | `string` | None | Tooltip text. |
| `accessibilityLabel` | `string` | None | Screen reader label. |
| `onValueChange` | `(timestampMs: number) => void` | None | Called with the proposed timestamp. |

```ts
type DatePickerMode = 'date' | 'time' | 'dateAndTime'

type DatePickerStyle = 'field' | 'graphical'
```

See [Common props](index.md#common-props).
