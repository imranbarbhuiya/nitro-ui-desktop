# Interactions and drag and drop

Add desktop pointer and keyboard behavior to any NitroUI `View`: hover, cursors, tooltips, right and middle clicks, keyboard focus, key events, and dragging files or text in and out.

Mobile views only know about touches. On the Mac, people expect a pointer that changes shape, tooltips, context menus, focus rings, and drag and drop. `useDesktopInteraction` adds them to an existing `View` through its ref, without changing how the view lays out or renders.

## Add hover, a cursor, and a tooltip

```tsx
import { useMemo, useRef, useState } from 'react'
import { useDesktopInteraction, type DesktopInteractionOptions } from 'nitro-ui-desktop'
import { Text, View, type ViewRef } from 'nitro-ui-renderer'

export function NoteCard({ title, onOpen }: { title: string; onOpen: () => void }) {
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

Only call `useDesktopInteraction` on desktop. In a component shared with iOS and Android, render a desktop-only child component that calls the hook behind `isDesktopSupported()`, or attach it outside React with [`attachDesktopInteraction`](#outside-react).

### When options apply

The hook attaches when the ref's view mounts, including a view that mounts later or conditionally, and moves to a new view when the ref changes. After every render it sends only the options that changed to native code. Callbacks are called through wrappers that read the latest options, so inline option objects and new callback functions on every render cost nothing; only adding or removing a callback reaches native code. `useMemo`, as above, is optional. `dragSource` is compared by reference, so keep the same object while its files and text don't change.

Every update applies the full set: an option you leave out goes back to its default.

## Right and middle clicks

`onSecondaryClick` runs on a right-click or Control-click, and `onMiddleClick` on a middle-button click. Both receive a `DesktopPointerEvent` with the position and modifier keys. Show a context menu with [`DesktopMenu.showContextMenu`](menus.md#context-menus):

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

`x` and `y` are in points from the view's top-left corner. `windowX` and `windowY` are from the top-left of the window's content.

## Keyboard focus and key events

Set `focusable: true` to let the view take keyboard focus, then call `focus()` and `blur()` on the attachment to move focus to it and away from it. A focused view shows a focus ring in the system accent color, following the view's corner radius, unless you set `showsFocusRing: false`.

```tsx
const attachment = useDesktopInteraction(ref, useMemo<DesktopInteractionOptions>(
  () => ({
    focusable: true,
    onFocusChange: (focused) => setFocused(focused),
    onKeyDown: (event) => {
      if (event.key === ' ') {
        togglePlayback()
        return true // Handled: don't pass it on
      }
      if (event.meta && event.key === 'k') {
        clearMarkers()
        return true
      }
      return false // Let the window and menus handle it
    },
  }),
  [],
))

// Later, for example after a dialog closes:
attachment.current?.focus()
```

`onKeyDown` returns `true` when it handled the key. Return `false` to pass the key on, so menu shortcuts and other views still get it. A Command shortcut that matches a menu item goes to the menu first and never reaches `onKeyDown`.

- `key` is the character the key types without modifiers (`NSEvent.charactersIgnoringModifiers`), such as `'k'` or `' '`. Function and arrow keys give a private-use character.
- `code` is the hardware key code (`NSEvent.keyCode`), the same for every keyboard layout.
- `meta` is Command and `alt` is Option.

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

## Drag files or text out of a view

Set `dragSource` to let people drag from the view into Finder, another app, or another drop target in your app. A drag starts after the pointer moves 4 points with the button held down.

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

`new DesktopViewAttachment(view, options)` is the same as `attachDesktopInteraction(view, options)`. Keep a reference to the attachment while you need it; when it's garbage-collected, it detaches.

`update(options)` sends only what changed since the last update. You can also set `cursor`, `tooltip`, `focusable`, `showsFocusRing`, and `acceptsDrop` one at a time as properties. Unlike `update`, that leaves the other options as they are.

## Cursors

| Value | Cursor |
| --- | --- |
| `'default'` | The arrow. |
| `'pointer'` | Pointing hand, for links and clickable cards. |
| `'text'` | I-beam. |
| `'crosshair'` | Crosshair. |
| `'grab'` | Open hand. |
| `'grabbing'` | Closed hand. |
| `'notAllowed'` | Operation not allowed. |
| `'resizeLeftRight'` | Horizontal resize. |
| `'resizeUpDown'` | Vertical resize. |
| `'copy'` | Drag copy. |

## Child views and clicks

The attachment adds a layer behind the view's children, so children that handle clicks themselves, such as buttons, text inputs, and views with tap gestures, keep their clicks. Hover and pointer movement are reported across the whole view, including over its children, and so are right, Control, and middle clicks. A Control-click on a view with `onSecondaryClick` is only a secondary click: it doesn't also click, focus, or start a drag. Clicking to focus and dragging out with `dragSource` start only on parts of the view that no child covers, such as its padding.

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
| `onSecondaryClick` | `(event) => void` | None | Right-click or Control-click. |
| `onMiddleClick` | `(event) => void` | None | Middle-button click. |
| `onFocusChange` | `(focused) => void` | None | The view gained or lost keyboard focus. |
| `onKeyDown` | `(event) => boolean` | None | A key was pressed while the view had focus. Return `true` if you handled it. |
| `onKeyUp` | `(event) => void` | None | A key was released while the view had focus. |
| `onDragHoverChange` | `(draggingOver) => void` | None | A drag entered or left the view. Needs `acceptsDrop`. |
| `onDrop` | `(event) => void` | None | Files or text were dropped. Needs `acceptsDrop`. |
| `onDragStart` | `() => void` | None | A drag from `dragSource` started. |
| `onDragEnd` | `(succeeded) => void` | None | That drag ended. `succeeded` is `true` when it was accepted. |

Hover and pointer events are reported whether or not the window is active.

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
| `x`, `y` | Position in points from the view's top-left corner. |
| `windowX`, `windowY` | Position from the top-left of the window's content. |
| `button` | `'left'`, `'right'`, or `'middle'`. |
| `clickCount` | `2` for a double click, and so on. |
| `shift`, `control`, `alt`, `meta` | Whether Shift, Control, Option, or Command was held. |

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
| `key` | The character the key types, ignoring modifiers. Arrow and function keys produce private-use characters. |
| `code` | The hardware key code, the same on every keyboard layout. |
| `isRepeat` | `true` for repeats while the key is held down. |
| `shift`, `control`, `alt`, `meta` | Whether Shift, Control, Option, or Command was held. |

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
