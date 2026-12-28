# Button

A native button (`NSButton` on macOS) for actions, with push, default, destructive, borderless, inline, and glass styles, and an optional toggle role.

Use `Button` for the actions in a desktop window: dialogs' confirm and cancel buttons, toolbar-like rows, and inline actions. On iOS and Android, use your own NitroUI button component.

## Example

```tsx
import { useState } from 'react'
import { Button } from 'nitro-ui-desktop'
import { View } from 'nitro-ui-renderer'

export function NoteActions({ onSave, onDelete }: { onSave: () => void; onDelete: () => void }) {
  const [pinned, setPinned] = useState(false)

  return (
    <View layout={{ flexDirection: 'row', gap: 8 }}>
      <Button title="Delete" variant="destructive" onPress={onDelete} />
      <Button title="Pin" symbolName="pin" role="toggle" pressed={pinned} onPressedChange={setPinned} />
      <Button title="Save" variant="default" onPress={onSave} />
    </View>
  )
}
```

## Variants

| `variant` | Looks like | Notes |
| --- | --- | --- |
| `'push'` | A standard rounded push button. | The default. |
| `'default'` | A push button in the accent color. | Return (Enter on Windows) presses it. Use it for the main action in a window or form, once per window. |
| `'destructive'` | A push button with a red bezel. | For actions that delete or discard data. |
| `'borderless'` | Text or an icon with no border. | `tintColor` colors the text and icon. |
| `'inline'` | A small rounded button for use inside lists and fields. | |
| `'glass'` | A Liquid Glass button. | macOS 26 and newer. Falls back to `'push'` on older versions and on Windows. |

`tintColor` sets the bezel color for every variant except `'borderless'`, where it colors the content.

## Icons

`symbolName` adds an SF Symbol before the title. Without a `title`, the button shows only the icon; set `accessibilityLabel` so a screen reader can name it.

```tsx
<Button symbolName="square.and.pencil" accessibilityLabel="New note" tooltip="New note" onPress={newNote} />
```

## Toggle buttons

With `role="toggle"`, the button stays pressed in or out. It's controlled: pass `pressed`, and update it in `onPressedChange`. If you don't update `pressed`, the button goes back to its previous state.

```tsx
<Button title="Bold" role="toggle" pressed={bold} onPressedChange={setBold} />
```

A click calls `onPressedChange` with the new state, then `onPress`.

## On Windows

Enter presses the `'default'` button from anywhere in the window, unless the control with focus takes the key or a sheet covers the button. `'glass'` looks like `'push'`. `tintColor` fills the button, and its text turns black or white, whichever is easier to read. On a toggle button, `tintColor` and the red of `'destructive'` show while it is pressed in.

## Props

```ts
interface ButtonProps extends Omit<SharedViewProps, 'children'> {
  title?: string
  symbolName?: string
  variant?: DesktopButtonVariant
  role?: DesktopButtonRole
  pressed?: boolean
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onPress?: () => void
  onPressedChange?: (pressed: boolean) => void
}
```

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `title` | `string` | `''` | Button text. |
| `symbolName` | `string` | None | SF Symbol shown before the title, or alone when there is no title. |
| `variant` | `DesktopButtonVariant` | `'push'` | See [Variants](#variants). |
| `role` | `DesktopButtonRole` | `'normal'` | `'toggle'` keeps the button pressed in or out. |
| `pressed` | `boolean` | `false` | Whether a toggle button is pressed in. Ignored for `'normal'`. |
| `disabled` | `boolean` | `false` | Dims the button and ignores clicks. |
| `size` | `ControlSize` | `'regular'` | Control size. |
| `tintColor` | `ColorValue` | None | Bezel color, or content color for `'borderless'`. |
| `tooltip` | `string` | None | Tooltip text. |
| `accessibilityLabel` | `string` | None | Screen reader label. |
| `onPress` | `() => void` | None | Called when the button is clicked. |
| `onPressedChange` | `(pressed: boolean) => void` | None | Called with the proposed state of a toggle button. |

```ts
type DesktopButtonVariant = 'push' | 'default' | 'destructive' | 'borderless' | 'inline' | 'glass'

type DesktopButtonRole = 'normal' | 'toggle'
```

See [Common props](index.md#common-props) for `SharedViewProps` and `ControlSize`.
