# App windows

Open more native windows, each with its own React tree, and control their size, position, title bar, and lifetime.

`createDesktopWindow` opens a WinUI 3 window on Windows or an `NSWindow` on macOS and renders a React element into it. Every window shares the app's JavaScript runtime, so windows can share state through module variables, stores, or context providers you render in each tree. `useWindowScene` works only in the app's first window, and throws in a window from `createDesktopWindow`.

The app host creates the first window. `createDesktopWindow` adds windows next to it. On Windows, each window shows the same [application menu](menus.md#set-the-menu-bar) above its React content.

A window stays open until it is closed or the JavaScript runtime reloads, even if you drop every reference to its `DesktopWindow`.

## Open a window

```tsx
import { useEffect, useRef } from 'react'
import {
  createDesktopWindow,
  DesktopWindowManager,
  isDesktopSupported,
  type DesktopWindow,
} from 'nitro-ui-desktop'
import { Text, View, type ViewRef } from 'nitro-ui-renderer'

function InspectorWindow({ win }: { win: DesktopWindow }) {
  const titleBarRef = useRef<ViewRef | null>(null)

  useEffect(() => {
    // Let people drag the window by this view, since the title bar is hidden.
    const drag = titleBarRef.current ? win.addDragRegion(titleBarRef.current) : undefined
    return () => drag?.remove()
  }, [win])

  return (
    <View layout={{ flex: 1 }} style={{ background: 0xf5f5f7ff }}>
      <View ref={titleBarRef} layout={{ height: 38, paddingLeft: 80, paddingRight: 144, justifyContent: 'center' }}>
        <Text fontWeight="semibold">Inspector</Text>
      </View>
      <View layout={{ flex: 1, padding: 16, gap: 12 }}>
        <Text>Selection details go here.</Text>
      </View>
    </View>
  )
}

let inspector: DesktopWindow | undefined

export function toggleInspector() {
  if (!isDesktopSupported()) return
  if (inspector !== undefined) {
    inspector.close()
    return
  }

  DesktopWindowManager.setLastWindowClosePolicy('quit')
  inspector = createDesktopWindow(
    {
      title: 'Inspector',
      width: 360,
      height: 480,
      minWidth: 300,
      minHeight: 320,
      titleBarStyle: 'hiddenInset',
      frameAutosaveName: 'Inspector',
    },
    (win) => <InspectorWindow win={win} />,
  )

  const closed = inspector.onClose(() => {
    closed.remove()
    inspector = undefined
  })
}
```

`frameAutosaveName` makes the app remember the window's size and position across launches. On Windows the frame is stored per user and app. A saved position that would leave the top of the window off screen is ignored. The `onClose` listener clears the module variable so the next call opens a new window.

## Size and position

Every size is a content size: the window's content area, not counting the title bar. That covers `width` and `height` (640 by 480 points by default), `minWidth`, `minHeight`, `maxWidth`, and `maxHeight`, and the sizes that `getFrame`, `setFrame`, `setSize`, `setMinSize`, `setMaxSize`, and `onResize` use.

Every position is the window's top-left corner, title bar included, in points from the top-left corner of the primary display, with `y` growing downward. That covers `x` and `y` in the options, `getFrame`, `setFrame`, `setPosition`, and `onMove`. A new window opens centered; when you pass only one of `x` and `y`, the other keeps its centered value.

```ts
const frame = win.getFrame() // { x, y, width, height }
win.setPosition(frame.x + 40, frame.y + 40)
win.setSize(800, 600)
win.setMinSize(480, 360)

const resized = win.onResize(({ width, height }) => {
  console.log(`Window is ${width}×${height}`)
})
```

`setSize` keeps the window's top-left corner in place. On Windows, changes to the size or position of a minimized, maximized or full-screen window take effect when it returns to normal. Pass `Infinity` to `setMaxSize` to remove a limit.

```ts
win.setMaxSize(Infinity, 900) // No width limit, at most 900 points tall
```

The setters throw for values that aren't finite or are out of range:

```text
Window frame must have finite coordinates and positive dimensions.
Window size must have positive finite dimensions.
Window position must have finite coordinates.
Window minSize must have nonnegative finite dimensions.
Window maxSize must have positive dimensions (Infinity removes the limit).
```

To place a window on a particular display, read the display frames from [`DesktopApp.getScreens()`](app.md#displays). They use the same coordinates. Windows uses device-independent pixels at each display’s scale. If two displays at different scales cover the same coordinates, the current scale takes priority.

## Title bar and background

`titleBarStyle` controls how the title bar looks:

| Value | Title bar | Content |
| --- | --- | --- |
| `'default'` | Standard title bar with the title. | Starts below the title bar. |
| `'transparent'` | Transparent, title shown (macOS only). | Extends under the title bar. |
| `'hiddenInset'` | Transparent, title hidden, window buttons shown. | Extends under the title bar. |
| `'hidden'` | Transparent, title and window buttons hidden. | Extends under the title bar. |

Windows supports `default`, `hidden` and `hiddenInset`. The `transparent` style throws on Windows.

When the content extends under the title bar, leave room for the window buttons (on the right on Windows and the left on macOS) and call `addDragRegion` on a view so people can still move the window. On Windows, custom drag regions handle the left mouse button. Touch and pen input stay with the view.

### Drag the main window

`addDragRegion` belongs to windows from `createDesktopWindow`, and its region goes away when the window closes. To make a view drag any window, including the app's first window, use `addWindowDragRegion`. It drags whichever window shows the view:

```tsx
import { useEffect, useRef } from 'react'
import { addWindowDragRegion, isDesktopSupported } from 'nitro-ui-desktop'
import { Text, View, type ViewRef } from 'nitro-ui-renderer'

export function MainTitleBar() {
  const barRef = useRef<ViewRef | null>(null)

  useEffect(() => {
    if (!isDesktopSupported() || barRef.current === null) return
    const drag = addWindowDragRegion(barRef.current)
    return () => drag.remove()
  }, [])

  return (
    <View ref={barRef} layout={{ height: 38, paddingLeft: 80, paddingRight: 144, justifyContent: 'center' }}>
      <Text fontWeight="semibold">Field Notes</Text>
    </View>
  )
}
```

`vibrancy` puts a translucent system material behind the window's content:

| Value | AppKit material |
| --- | --- |
| `'none'` | No material. The root view gets an opaque white background. |
| `'window'` | `.windowBackground` |
| `'sidebar'` | `.sidebar` |
| `'hud'` | `.hudWindow` |
| `'popover'` | `.popover` |
| `'sheet'` | `.sheet` |
| `'underWindow'` | `.underWindowBackground` |
| `'header'` | `.headerView` |

Windows supports `'none'` and `'window'`. The latter uses the system Mica backdrop, which can fall back to a solid color. Other values throw on Windows.

With `'none'`, the white background stays white in Dark Mode. Set a background color on your root `View` to follow the system appearance. With any other value, the root view is transparent, so leave your root `View` without a background for the material to show through. The root background is chosen when the window is created; assigning `vibrancy` later changes the material but not that background.

You can change `title`, `titleBarStyle`, `vibrancy`, `alwaysOnTop`, `resizable`, `closable`, and `minimizable` after the window opens by assigning to the property:

```ts
win.title = 'Inspector (2 items)'
win.alwaysOnTop = true
win.vibrancy = 'window'
```

## Show, focus, and full screen

New windows are shown without taking focus. Pass `show: false` to create a window hidden and show it later.

```ts
win.show() // Bring to front without focusing
win.focus() // Bring to front and make it the key window
win.hide()
win.minimize()
win.setFullscreen(true)

const focus = win.onFocus(() => console.log('focused'))
const blur = win.onBlur(() => console.log('blurred'))
const fullscreen = win.onFullscreenChange((isFullscreen) => console.log(isFullscreen))
```

`alwaysOnTop: true` keeps the window above normal windows, using the floating window level.

## Closing

`close()` closes the window as if the person clicked the close button. It asks the close handler first:

```ts
import { DesktopDialog, type DesktopWindow } from 'nitro-ui-desktop'

win.setShouldCloseHandler(() => {
  if (!hasUnsavedChanges()) return true
  void confirmAndClose(win)
  return false // Keep the window open for now
})

async function confirmAndClose(target: DesktopWindow) {
  const { buttonIndex } = await DesktopDialog.showMessageBox({
    title: 'Discard changes?',
    buttons: ['Discard', 'Cancel'],
    style: 'warning',
    parentWindow: target,
  })
  if (buttonIndex === 0) target.destroy()
}
```

Passing `parentWindow` shows the [dialog](dialogs.md#attach-to-a-window) as a sheet on macOS or a modal window on Windows.

The handler runs synchronously and returns `true` to close or `false` to keep the window open. A handler that throws lets the window close. Pass `undefined` to remove it.

`destroy()` closes the window right away without asking the handler.

Either way, `onClose` listeners run, then the window's React tree unmounts and its native resources are released. After that, the `DesktopWindow` object no longer does anything: methods return without effect, and `getFrame()` returns zeros.

### When the last window closes

`DesktopWindowManager.setLastWindowClosePolicy` decides what happens when the last window of the app closes, including the first window:

- `'keepRunning'` (default on macOS) keeps the app running. On macOS, people can quit with Cmd+Q or the app menu.
- `'quit'` (default on Windows) closes the app.

On Windows, closing the main window while another window is visible hides the main window and keeps the runtime alive. Closing the last visible window asks the app to quit unless the policy is `'keepRunning'`. Minimized windows count as visible. Hidden windows still count toward `getOpenWindowCount()` but don't prevent a quit request. If the quit handler vetoes the request, the main window returns.

Calling `hide()` alone never triggers a quit request. If your app hides all its windows or uses `'keepRunning'`, give people a way to call `DesktopApp.show()` or `DesktopApp.quit()`, such as a [tray menu](tray.md#add-an-icon-with-a-menu) or a [global shortcut](shortcuts.md).

A runtime reload restores the platform default, so set the policy at startup.

## Count windows

```ts
DesktopWindowManager.getOpenWindowCount() // Windows from createDesktopWindow that are open
```

## On iOS and Android

`createDesktopWindow`, `addWindowDragRegion`, and every `DesktopWindowManager` method throw when `isDesktopSupported()` is `false`. Use a modal screen or navigation on mobile instead.

## Types

```ts
function createDesktopWindow(
  options: DesktopWindowOptions,
  render: (win: DesktopWindow) => ReactElement,
): DesktopWindow
```

`render` runs once, right after the window is created. Keep state in components inside the element it returns, not in the `render` function.

```ts
type DesktopWindowOptions = {
  title?: string
  width?: number
  height?: number
  x?: number
  y?: number
  minWidth?: number
  minHeight?: number
  maxWidth?: number
  maxHeight?: number
  resizable?: boolean
  closable?: boolean
  minimizable?: boolean
  fullscreen?: boolean
  alwaysOnTop?: boolean
  titleBarStyle?: TitleBarStyle
  vibrancy?: WindowVibrancy
  frameAutosaveName?: string
  show?: boolean
}
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `title` | `string` | `''` | Window title. |
| `width` | `number` | `640` | Content width in points. A value that isn't a positive, finite number uses the default. |
| `height` | `number` | `480` | Content height in points. A value that isn't a positive, finite number uses the default. |
| `x` | `number` | Centered | Left edge from the left of the primary display. When only `y` is set, `x` keeps its centered value. |
| `y` | `number` | Centered | Top edge, title bar included, from the top of the primary display. When only `x` is set, `y` keeps its centered value. |
| `minWidth` | `number` | None | Minimum width people can resize to. |
| `minHeight` | `number` | None | Minimum height people can resize to. |
| `maxWidth` | `number` | None | Maximum width people can resize to. |
| `maxHeight` | `number` | None | Maximum height people can resize to. |
| `resizable` | `boolean` | `true` | Whether people can resize the window. |
| `closable` | `boolean` | `true` | Whether the window has an enabled close button. |
| `minimizable` | `boolean` | `true` | Whether the window can be minimized. |
| `fullscreen` | `boolean` | `false` | Enter full screen right after opening. |
| `alwaysOnTop` | `boolean` | `false` | Keep the window above normal windows. |
| `titleBarStyle` | `TitleBarStyle` | `'default'` | See [Title bar and background](#title-bar-and-background). |
| `vibrancy` | `WindowVibrancy` | `'none'` | See [Title bar and background](#title-bar-and-background). |
| `frameAutosaveName` | `string` | None | Name the app uses to save and restore the window frame. Use a different name for each kind of window. |
| `show` | `boolean` | `true` | Show the window when it's created, without making it the key window. |

```ts
class DesktopWindow {
  readonly id: string
  title: string
  readonly isVisible: boolean
  readonly isFocused: boolean
  readonly isFullscreen: boolean
  readonly isMinimized: boolean
  alwaysOnTop: boolean
  resizable: boolean
  closable: boolean
  minimizable: boolean
  vibrancy: WindowVibrancy
  titleBarStyle: TitleBarStyle

  getFrame(): WindowFrame
  setFrame(frame: WindowFrame): void
  setSize(width: number, height: number): void
  setPosition(x: number, y: number): void
  setMinSize(width: number, height: number): void
  setMaxSize(width: number, height: number): void
  show(): void
  hide(): void
  focus(): void
  minimize(): void
  setFullscreen(fullscreen: boolean): void
  close(): void
  destroy(): void
  addDragRegion(view: ViewSpec): DesktopSubscription
  setShouldCloseHandler(handler?: () => boolean): void

  onFocus(listener: () => void): DesktopSubscription
  onBlur(listener: () => void): DesktopSubscription
  onMove(listener: (position: WindowPosition) => void): DesktopSubscription
  onResize(listener: (size: WindowSize) => void): DesktopSubscription
  onClose(listener: () => void): DesktopSubscription
  onFullscreenChange(listener: (isFullscreen: boolean) => void): DesktopSubscription
}
```

You don't construct `DesktopWindow` yourself; `createDesktopWindow` returns one and passes it to `render`.

| Member | Description |
| --- | --- |
| `id` | A unique ID for the window. |
| `isVisible` | Whether the window is on screen. |
| `isFocused` | Whether the window is the key window. |
| `isFullscreen`, `isMinimized` | The window's current state. |
| `addDragRegion(view)` | Lets people move the window by dragging `view`. Pass a `View` ref. `remove()` the subscription to stop. |
| `setShouldCloseHandler(handler)` | See [Closing](#closing). |

```ts
function addWindowDragRegion(view: ViewSpec): DesktopSubscription
```

Lets people drag the window that shows `view` by dragging the view, in any window including the first one. `remove()` the subscription to stop.

```ts
const DesktopWindowManager: {
  setLastWindowClosePolicy(policy: LastWindowClosePolicy): void
  getLastWindowClosePolicy(): LastWindowClosePolicy
  getOpenWindowCount(): number
}
```

`WindowFrame`, `WindowSize`, and `WindowPosition` follow the rules in [Size and position](#size-and-position): `x` and `y` are the top-left corner, title bar included, and `width` and `height` are content sizes.

```ts
type WindowFrame = {
  x: number
  y: number
  width: number
  height: number
}

type WindowSize = {
  width: number
  height: number
}

type WindowPosition = {
  x: number
  y: number
}

type TitleBarStyle = 'default' | 'hidden' | 'transparent' | 'hiddenInset'

type WindowVibrancy = 'none' | 'window' | 'sidebar' | 'hud' | 'popover' | 'sheet' | 'underWindow' | 'header'

type LastWindowClosePolicy = 'keepRunning' | 'quit'
```
