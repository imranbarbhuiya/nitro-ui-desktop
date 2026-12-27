# Interactions and drag and drop

Add pointer events, keyboard focus and drag and drop to a NitroUI `View` on macOS and Windows.

`useDesktopInteraction` attaches to an existing view through its ref. You can set a tooltip or cursor, respond to a right-click, handle keys and exchange files or text with other apps.

## Add hover, a cursor, and a tooltip

```tsx
import { useMemo, useRef, useState } from 'react'
import { useDesktopInteraction, type DesktopInteractionOptions } from 'nitro-ui-desktop'
import { Text, View, type ViewRef } from 'nitro-ui-renderer'

export function NoteCard({ title }: { title: string }) {
  const ref = useRef<ViewRef | null>(null)
  const [hovered, setHovered] = useState(false)

  const interaction = useMemo<DesktopInteractionOptions>(
    () => ({
      cursor: 'pointer',
      tooltip: 'Open note',
      onHoverChange: (isHovered) => setHovered(isHovered),
    }),
    [],
  )
  useDesktopInteraction(ref, interaction)

  return (
    <View
      ref={ref}
      layout={{ padding: 12 }}
      style={{ background: hovered ? 0xe8eefcff : 0xf5f5f7ff, cornerRadius: 8 }}
    >
      <Text fontWeight="semibold">{title}</Text>
    </View>
  )
}
```

In shared code, call `useDesktopInteraction` in a child component that only renders when `isDesktopSupported()` is true. You can also attach the interaction outside React with [`attachDesktopInteraction`](#outside-react).

### When options apply

The hook attaches when the ref's view mounts, including a view that mounts later or conditionally, and moves to a new view when the ref changes. After every render it sends only the options that changed to native code. Callbacks are called through wrappers that read the latest options, so inline option objects and new callback functions on every render cost nothing; only adding or removing a callback reaches native code. `useMemo`, as above, is optional. `dragSource` is compared by reference, so keep the same object while its files and text don't change.

Each update resets omitted options to their defaults. On Windows a new attachment replaces the previous one on that view, so put all the view's options in one hook.

## Right and middle clicks

`onSecondaryClick` runs on a right-click, and `onMiddleClick` on a middle-button click. On macOS, Control-click also triggers `onSecondaryClick`. On Windows, Ctrl+left-click remains a primary click. Both callbacks receive a `DesktopPointerEvent` with the position and modifier keys. You can use the position to open a [context menu](menus.md#context-menus).

```ts
const interaction = useMemo<DesktopInteractionOptions>(
  () => ({
    onSecondaryClick: (event) => {
      if (ref.current === null) return
      DesktopMenu.showContextMenu(
        [
          { label: 'Duplicate', onClick: duplicate },
          { label: 'Delete', onClick: remove },
        ],
        { x: event.x, y: event.y, view: ref.current },
      )
    },
    onMiddleClick: () => openInNewWindow(),
  }),
  [duplicate, remove, openInNewWindow],
)
```

`x` and `y` are relative to the view's top-left corner. `windowX` and `windowY` are relative to the top-left of the window's content. Positions use points on macOS and device-independent pixels on Windows.

## Keyboard focus and key events

Set `focusable: true` to let the view take keyboard focus. Call `focus()` and `blur()` on the attachment to give it focus and move focus away. Windows adds the view to the tab order and uses WinUI's system focus visual. On macOS the ring follows the view's corner radius and uses the system accent color. Set `showsFocusRing: false` to hide it.

```tsx
import { isMacOS } from 'nitro-ui-desktop'

const attachment = useDesktopInteraction(ref, useMemo<DesktopInteractionOptions>(
  () => ({
    focusable: true,
    onFocusChange: (focused) => setFocused(focused),
    onKeyDown: (event) => {
      if (event.key === ' ') {
        togglePlayback()
        return true // Handled: don't pass it on
      }
      if ((isMacOS() ? event.meta : event.control) && event.key === 'k') {
        clearMarkers()
        return true
      }
      return false // Continue normal key handling
    },
  }),
  [],
))

// Later, for example after a dialog closes:
attachment.current?.focus()
```

Return `true` from `onKeyDown` to consume a key or `false` to let normal handling continue. On macOS a Command shortcut that matches a menu item goes to the menu first. On Windows the window controller and menu shortcuts get the key before the focused view. A focused child, such as a text input, keeps its own key events.

- `key` depends on the keyboard layout. macOS uses [AppKit's `charactersIgnoringModifiers`](https://developer.apple.com/documentation/appkit/nsevent/charactersignoringmodifiers), which preserves Shift. Windows uses the unshifted character. Shift+K gives `'K'` on macOS and `'k'` on Windows. Backspace gives `'\x7f'` on macOS and `'\b'` on Windows. Arrow and function keys give private-use characters. Windows returns an empty string for keys with no character mapping.
- `code` is platform-specific. macOS reports `NSEvent.keyCode`. Windows reports a scan code with the `0xE000` prefix for extended keys, or `0` when unavailable.
- On macOS, `meta` is Command and `alt` is Option. On Windows they are the Windows key and Alt. Windows keeps AltGr distinct from Ctrl+Alt in key events.

## Drop files and text on a view

```tsx
const [dragOver, setDragOver] = useState(false)

useDesktopInteraction(ref, useMemo<DesktopInteractionOptions>(
  () => ({
    acceptsDrop: true,
    onDragHoverChange: (isOver) => setDragOver(isOver),
    onDrop: (event) => {
      if (event.files.length > 0) importFiles(event.files)
      else if (event.text !== undefined) importText(event.text)
    },
  }),
  [],
))
```

With `acceptsDrop: true`, the view accepts drags that contain files or text. `onDragHoverChange` runs with `true` when a drag enters the view and `false` when it leaves or drops. `onDrop` receives the absolute paths of the dropped files, the dropped text, and the drop position in view coordinates.

On Windows the source must allow copying. Windows reports files and folders that have a path and any text it can read. If neither is available, the drop is declined and `onDrop` doesn't run.

## Drag files or text out of a view

Set `dragSource` to let people drag from the view into Finder, File Explorer, another app or another drop target in your app. On macOS a drag starts after the pointer moves 4 points with the button held down. Windows uses WinUI's drag threshold.

```ts
useDesktopInteraction(ref, useMemo<DesktopInteractionOptions>(
  () => ({
    dragSource: { files: [exportPath], text: noteTitle },
    onDragStart: () => setDragging(true),
    onDragEnd: (succeeded) => {
      setDragging(false)
      if (succeeded) showToast('Copied')
    },
  }),
  [exportPath, noteTitle],
))
```

Dragged items are offered as copies. `onDragEnd` receives `true` when the drop target accepted them. A `dragSource` with no files and no text doesn't start a drag.

On Windows, supply nonempty text or absolute paths to existing files or folders on local drives. Windows ignores empty paths. If any other path is invalid or inaccessible, Windows cancels the entire drag before `onDragStart`, even if you also supplied text.

## Outside React

`attachDesktopInteraction(view, options)` does the same thing without a hook. It returns a `DesktopViewAttachment` that you update and detach yourself:

```ts
import { attachDesktopInteraction, isDesktopSupported } from 'nitro-ui-desktop'

if (isDesktopSupported() && view !== null) {
  const attachment = attachDesktopInteraction(view, { cursor: 'grab', tooltip: 'Drag to reorder' })
  attachment.update({ cursor: 'grabbing', tooltip: 'Drag to reorder' })
  attachment.detach()
}
```

`new DesktopViewAttachment(view, options)` is the same as `attachDesktopInteraction(view, options)`. Keep a reference to the attachment while you need it. It detaches when garbage-collected. On Windows, attaching again to the same view detaches the first attachment, including one created by the hook.

`update(options)` sends only what changed since the last update. You can also set `cursor`, `tooltip`, `focusable`, `showsFocusRing`, and `acceptsDrop` one at a time as properties. Unlike `update`, that leaves the other options as they are.

## Cursors

| Value | macOS | Windows |
| --- | --- | --- |
| `'default'` | Arrow | Native cursor, including the hand for tap gestures |
| `'pointer'` | Pointing hand | Hand |
| `'text'` | I-beam | I-beam |
| `'crosshair'` | Crosshair | Crosshair |
| `'grab'` | Open hand | Hand |
| `'grabbing'` | Closed hand | Four-way arrow |
| `'notAllowed'` | Operation not allowed | Operation not allowed |
| `'resizeLeftRight'` | Horizontal resize | Horizontal resize |
| `'resizeUpDown'` | Vertical resize | Vertical resize |
| `'copy'` | Drag copy | Throws when set directly |

Windows shows the copy cursor automatically during a drag over a target that accepts copies. Leave `cursor` unset or use a supported cursor for the view itself.

## Child views and clicks

Buttons, text inputs and views with tap gestures keep their clicks. Hover, pointer movement and right and middle clicks are reported across the whole view, including over children. To focus the parent or start a drag from it, press on an uncovered part of the view, such as its padding. On macOS a Control-click handled by `onSecondaryClick` doesn't trigger a primary click, focus or drag.

## On iOS and Android

When `isDesktopSupported()` is `false`, `attachDesktopInteraction` and `new DesktopViewAttachment` throw, and `useDesktopInteraction` throws from its effect once the ref holds a view. Mobile platforms have their own touch gestures in NitroUI.

## Types

```ts
function useDesktopInteraction(
  viewRef: RefObject<ViewSpec | null>,
  options: DesktopInteractionOptions,
): RefObject<DesktopViewAttachment | null>

function attachDesktopInteraction(view: ViewSpec, options?: DesktopInteractionOptions): DesktopViewAttachment
```

`useDesktopInteraction` attaches when the component mounts, detaches when it unmounts, and returns a ref to the attachment.

```ts
interface DesktopInteractionOptions {
  cursor?: CursorStyle
  tooltip?: string
  focusable?: boolean
  showsFocusRing?: boolean
  acceptsDrop?: boolean
  dragSource?: DragDropPayload
  onHoverChange?: (hovered: boolean, x: number, y: number) => void
  onPointerMove?: (x: number, y: number) => void
  onSecondaryClick?: (event: DesktopPointerEvent) => void
  onMiddleClick?: (event: DesktopPointerEvent) => void
  onFocusChange?: (focused: boolean) => void
  onKeyDown?: (event: DesktopKeyEvent) => boolean
  onKeyUp?: (event: DesktopKeyEvent) => void
  onDragHoverChange?: (draggingOver: boolean) => void
  onDrop?: (event: DropEvent) => void
  onDragStart?: () => void
  onDragEnd?: (succeeded: boolean) => void
}
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `cursor` | `CursorStyle` | `'default'` | Cursor shown over the view. |
| `tooltip` | `string` | None | Tooltip shown when the pointer rests on the view. |
| `focusable` | `boolean` | `false` | Whether the view can take keyboard focus. |
| `showsFocusRing` | `boolean` | `true` | Draw a focus ring while the view has focus. |
| `acceptsDrop` | `boolean` | `false` | Accept dragged files and text. |
| `dragSource` | `DragDropPayload` | None | Files and text to drag out of the view. |
| `onHoverChange` | `(hovered, x, y) => void` | None | The pointer entered (`true`) or left (`false`) the view, with its position. |
| `onPointerMove` | `(x, y) => void` | None | The pointer moved over the view. Runs often; keep it cheap. |
| `onSecondaryClick` | `(event) => void` | None | Right-click on either platform or Control-click on macOS. |
| `onMiddleClick` | `(event) => void` | None | Middle-button click. |
| `onFocusChange` | `(focused) => void` | None | The view gained or lost keyboard focus. |
| `onKeyDown` | `(event) => boolean` | None | A key was pressed while the view had focus. Return `true` if you handled it. |
| `onKeyUp` | `(event) => void` | None | A key was released while the view had focus. |
| `onDragHoverChange` | `(draggingOver) => void` | None | A drag entered or left the view. Needs `acceptsDrop`. |
| `onDrop` | `(event) => void` | None | Files or text were dropped. Needs `acceptsDrop`. |
| `onDragStart` | `() => void` | None | A drag from `dragSource` started. |
| `onDragEnd` | `(succeeded) => void` | None | That drag ended. `succeeded` is `true` when it was accepted. |

On macOS, hover and pointer events are reported even when the window is inactive. On Windows, hover, pointer movement and click callbacks track the mouse and pen. A touch can still start a WinUI drag.

```ts
class DesktopViewAttachment {
  constructor(view: ViewSpec, options?: DesktopInteractionOptions)

  cursor: CursorStyle
  tooltip: string | undefined
  focusable: boolean
  showsFocusRing: boolean
  readonly isFocused: boolean
  acceptsDrop: boolean

  focus(): boolean
  blur(): boolean
  update(options: DesktopInteractionOptions): void
  detach(): void
}
```

| Member | Description |
| --- | --- |
| `isFocused` | Whether the view has keyboard focus. |
| `focus()` | Give the view keyboard focus. Returns `false` when it isn't `focusable` or isn't in a window. |
| `blur()` | Remove keyboard focus from the view. Returns `false` when it didn't have focus. |
| `update(options)` | Apply a full set of options. Left-out options go back to their defaults. |
| `detach()` | Remove everything the attachment added to the view. |

```ts
type DesktopPointerEvent = {
  x: number
  y: number
  windowX: number
  windowY: number
  button: PointerButton
  clickCount: number
  shift: boolean
  control: boolean
  alt: boolean
  meta: boolean
}
```

| Field | Description |
| --- | --- |
| `x`, `y` | Position from the view's top-left corner in points on macOS or device-independent pixels on Windows. |
| `windowX`, `windowY` | Position from the top-left of the window's content. |
| `button` | `'left'`, `'right'`, or `'middle'`. |
| `clickCount` | `2` for a double click, and so on. |
| `shift`, `control`, `alt`, `meta` | Shift, Control, Option or Alt, and Command or the Windows key. |

```ts
type DesktopKeyEvent = {
  key: string
  code: number
  isRepeat: boolean
  shift: boolean
  control: boolean
  alt: boolean
  meta: boolean
}
```

| Field | Description |
| --- | --- |
| `key` | The [key character](#keyboard-focus-and-key-events) for this layout and platform. |
| `code` | The macOS hardware key code or Windows scan code. |
| `isRepeat` | `true` for repeats while the key is held down. |
| `shift`, `control`, `alt`, `meta` | Shift, Control, Option or Alt, and Command or the Windows key. |

```ts
type DragDropPayload = {
  text?: string
  files: string[]
}

type DropEvent = {
  x: number
  y: number
  text?: string
  files: string[]
}

type CursorStyle =
  | 'default'
  | 'pointer'
  | 'text'
  | 'crosshair'
  | 'grab'
  | 'grabbing'
  | 'notAllowed'
  | 'resizeLeftRight'
  | 'resizeUpDown'
  | 'copy'

type PointerButton = 'left' | 'right' | 'middle'
```
