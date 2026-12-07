# Desktop APIs (`nitro-ui-desktop`)

`nitro-ui-desktop` provides desktop APIs and native AppKit controls on macOS.

Install the `nitro-ui-desktop` release with the same version as `nitro-ui-macos` (`prepare` stops with an error on a mismatched pair) and run `prepare`:

```sh
bun add nitro-ui-desktop@<nitro-ui-macos version>
bun run macos:prepare
```

All imports from `nitro-ui-desktop` are safe on iOS and Android (native HybridObjects are not looked up at module load). Guard calls with `isDesktopSupported()` or `isMacOS()` in cross-platform code.

## Platform guards

Exports: `isDesktopSupported`, `isMacOS`, `assertDesktopSupported`, `assertMacOSSupported`.

```ts
import {
  assertDesktopSupported,
  assertMacOSSupported,
  isDesktopSupported,
  isMacOS,
} from 'nitro-ui-desktop'

if (isDesktopSupported()) {
  assertDesktopSupported('MyFeature')
}

if (isMacOS()) {
  assertMacOSSupported('DockBadge')
}
```

## Windows

Exports: `createDesktopWindow`, `DesktopWindow`, `DesktopWindowManager`, `addWindowDragRegion`.

`createDesktopWindow` opens an `NSWindow` with its own React root sharing the same JS runtime. The window stays open until it is closed or the runtime reloads, even if you drop the `DesktopWindow`. To make a view drag the main window (or any window), use `addWindowDragRegion(view)`.

```tsx
import { useEffect, useRef } from 'react'
import {
  Button,
  createDesktopWindow,
  DesktopWindowManager,
  type DesktopWindow,
} from 'nitro-ui-desktop'
import { Text, View, type ViewRef } from 'nitro-ui-renderer'

function InspectorWindow({ win }: { win: DesktopWindow }) {
  const dragBarRef = useRef<ViewRef | null>(null)

  useEffect(() => {
    win.setShouldCloseHandler(() => true)
    const dragSub = dragBarRef.current ? win.addDragRegion(dragBarRef.current) : undefined
    return () => {
      win.setShouldCloseHandler(undefined)
      dragSub?.remove()
    }
  }, [win])

  return (
    <View layout={{ flex: 1, padding: 16, gap: 12 }}>
      <View ref={dragBarRef} layout={{ height: 28 }}>
        <Text fontWeight="semibold">Drag bar</Text>
      </View>
      <Button title="Close" onPress={() => win.close()} />
    </View>
  )
}

export function openInspector(): DesktopWindow {
  DesktopWindowManager.setLastWindowClosePolicy('keepRunning') // or 'quit'
  const win = createDesktopWindow(
    {
      title: 'Inspector',
      width: 420,
      height: 300,
      minWidth: 320,
      minHeight: 200,
      titleBarStyle: 'hiddenInset', // 'default' | 'hidden' | 'transparent' | 'hiddenInset'
      vibrancy: 'sidebar', // 'none' | 'window' | 'sidebar' | 'hud' | 'popover' | 'sheet' | 'underWindow' | 'header'
      frameAutosaveName: 'InspectorWindow',
    },
    (desktopWin) => <InspectorWindow win={desktopWin} />,
  )
  const sub = win.onClose(() => {
    sub.remove()
    console.log('Inspector closed')
  })
  return win
}
```

`DesktopWindow` members:
- Properties: `id`, `title`, `isVisible`, `isFocused`, `isFullscreen`, `isMinimized`, `alwaysOnTop`, `resizable`, `closable`, `minimizable`, `vibrancy`, `titleBarStyle`
- Methods: `getFrame()`, `setFrame(frame)`, `setSize(w, h)`, `setPosition(x, y)`, `setMinSize(w, h)`, `setMaxSize(w, h)`, `show()`, `hide()`, `focus()`, `minimize()`, `setFullscreen(bool)`, `close()` (honors `setShouldCloseHandler`), `destroy()` (unmounts and closes immediately), `addDragRegion(view)`, `setShouldCloseHandler(handler?)`
- Events (return `DesktopSubscription` with `remove()`): `onFocus`, `onBlur`, `onMove`, `onResize`, `onClose`, `onFullscreenChange`

Geometry: `x` and `y` (in options, `getFrame`, `setFrame`, `setPosition` and `onMove`) are the window's top-left corner, title bar included, in points from the top-left of the primary display. Widths and heights (`width`, `height`, the min and max sizes, `getFrame`, `setFrame`, `setSize` and `onResize`) are content sizes, excluding the title bar. Pass `Infinity` to `setMaxSize` to remove a limit. When only one of `x` and `y` is given, the other keeps the centered position.

`DesktopWindowManager` methods: `setLastWindowClosePolicy(policy)`, `getLastWindowClosePolicy()`, `getOpenWindowCount()`. The close policy returns to `'keepRunning'` when the runtime reloads.

## Menus

Exports: `DesktopMenu` (and types `MenuItem`, `SetApplicationMenuOptions`).

By default, `setApplicationMenu` preserves and merges the standard Edit menu (`mergeDefaultEditMenu: true`) if you do not define one.

```ts
import { DesktopMenu, type MenuItem } from 'nitro-ui-desktop'

const menu: MenuItem[] = [
  {
    label: 'MyApp',
    submenu: [
      { role: 'about' },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'quit' },
    ],
  },
  {
    label: 'File',
    submenu: [
      {
        id: 'file-save',
        label: 'Save',
        shortcut: 'CmdOrCtrl+S',
        onClick: () => console.log('Saved'),
      },
    ],
  },
]

DesktopMenu.setApplicationMenu(menu)
DesktopMenu.updateMenuItem('file-save', { enabled: false, checked: true })
// Restore the host's default menu bar captured before the first setApplicationMenu call:
DesktopMenu.resetApplicationMenu()

// Context menu (optionally anchored to a ViewRef / ViewSpec)
DesktopMenu.showContextMenu(
  [{ label: 'Copy Path', onClick: () => console.log('copied') }],
  { x: 20, y: 20 },
)

// macOS Dock menu
DesktopMenu.setDockMenu([{ label: 'New Window', onClick: () => console.log('new') }])
DesktopMenu.clearDockMenu()
```

Supported `MenuItemRole` values: `'none'`, `'about'`, `'hide'`, `'hideOthers'`, `'unhide'`, `'quit'`, `'undo'`, `'redo'`, `'cut'`, `'copy'`, `'paste'`, `'delete'`, `'selectAll'`, `'close'`, `'minimize'`, `'zoom'`, `'toggleFullscreen'`, `'front'`.

- `shortcut` uses the accelerator syntax described under [Global shortcuts](#global-shortcuts), plus `+` as a key (`'Cmd++'` or `'Cmd+Plus'`). An unknown key makes `setApplicationMenu`, `showContextMenu`, `setDockMenu` and `DesktopTray.setMenu` throw. An empty `shortcut` means no shortcut, and also removes a role item's default shortcut.
- `updateMenuItem` changes items of the application menu only. `enabled` has no effect on role items, which AppKit enables from the focused view.
- `showContextMenu` returns after the menu closes; JS does not run while it is open. Without `view`, `x` and `y` are screen points from the top-left of the primary display; with `view`, they are points in that view.

## Menu bar tray

Export: `DesktopTray`.

```ts
import { DesktopTray } from 'nitro-ui-desktop'

const tray = new DesktopTray({
  title: 'Sync',
  tooltip: 'MyApp status',
  symbolName: 'arrow.triangle.2.circlepath',
  isTemplate: true,
})

tray.setMenu([
  { label: 'Sync Now', onClick: () => console.log('syncing') },
  { type: 'separator' },
  { label: 'Quit', role: 'quit' },
])

tray.setOnClick((button) => {
  console.log('Clicked tray with', button) // 'left' | 'right'
})

// When both setMenu and setOnClick are set, clicking (left or right) opens the menu and calls
// the onClick listener as it opens (calling setMenu inside onClick updates the opening menu).
// Other icon setters: tray.setIconFromFile(path, true), tray.setIconFromImage(image, true), tray.setIconFromSymbol('star', true)
// Call tray.clearMenu() to remove the menu, and tray.remove() when unmounting.
```

A tray stays in the menu bar until you call `remove()` or the runtime reloads, even if you drop your `DesktopTray` reference.

## Dialogs

Export: `DesktopDialog`. Pass `parentWindow` (a `DesktopWindow`) or `parentView` (any view, for example one in the main window) to attach the dialog as a sheet to that window. Without either, the open and save panels open in their own windows, and the message box is app-modal: JS does not run until it is dismissed. Closing a window ends its sheet: panels resolve as canceled and the message box with `buttonIndex: -1`.

```ts
import { DesktopDialog } from 'nitro-ui-desktop'

const openResult = await DesktopDialog.showOpenDialog({
  title: 'Choose markdown files',
  canChooseFiles: true,
  canChooseDirectories: false,
  allowsMultipleSelection: true,
  filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
})
if (!openResult.canceled) {
  console.log(openResult.paths)
}

const saveResult = await DesktopDialog.showSaveDialog({
  title: 'Export report',
  defaultFileName: 'report.txt',
})
if (!saveResult.canceled && saveResult.path !== undefined) {
  console.log(saveResult.path)
}

const answer = await DesktopDialog.showMessageBox({
  title: 'Discard changes?',
  message: 'Unsaved edits will be lost.',
  style: 'warning', // 'info' | 'warning' | 'critical'
  buttons: ['Discard', 'Cancel'],
})
console.log('Clicked button index:', answer.buttonIndex)
```

## Clipboard

Exports: `DesktopClipboard`, `getDesktopClipboard`.

```ts
import { DesktopClipboard, getDesktopClipboard } from 'nitro-ui-desktop'

const clipboard = getDesktopClipboard()
clipboard.setText('hello')
console.log(clipboard.getText(), clipboard.changeCount)

clipboard.setHtml('<b>hello</b>', 'hello')
console.log(clipboard.getHtml())

clipboard.setFiles(['/path/to/file.txt'])
console.log(clipboard.getFiles())

// Also supports clipboard.getImage() / clipboard.setImage(image) and clipboard.clear().
// For a named macOS pasteboard:
const custom = new DesktopClipboard('com.example.myapp.scratch')
custom.setText('draft')
// Named pasteboards are shared by every DesktopClipboard (and app) using the name.
// Release one when you no longer need it; the general and other system pasteboards cannot be released.
custom.release()
```

## Notifications

Export: `DesktopNotifications`.

Requires a bundled `.app` with a non-empty `CFBundleIdentifier` (`getPermissionStatus()` returns `'unavailable'` otherwise) and user authorization. Delivered notifications present as banner and list even while the app is frontmost (without sound).

```ts
import { DesktopNotifications } from 'nitro-ui-desktop'

const clickSub = DesktopNotifications.onClick((event) => {
  console.log('Notification clicked:', event.id, event.actionId)
})

let status = await DesktopNotifications.getPermissionStatus()
if (status === 'notDetermined') {
  status = await DesktopNotifications.requestPermission()
}

if (status === 'authorized' || status === 'provisional') {
  const id = await DesktopNotifications.show({
    title: 'Export complete',
    subtitle: 'Quarterly Report',
    body: 'Saved to Downloads.',
    actions: [{ id: 'open', title: 'Open' }],
  })
  // Later, if needed:
  DesktopNotifications.cancel(id)
}

clickSub.remove()
```

A click that arrives while no `onClick` listener is registered is queued and delivered to the next listener. To receive the click that launched the app, register `onClick` while the bundle first runs (at module scope), so the notification delegate is installed before launching finishes.

## Shell

Export: `DesktopShell`.

```ts
import { DesktopShell } from 'nitro-ui-desktop'

await DesktopShell.openUrl('https://example.com')
await DesktopShell.openPath('/path/to/document.pdf')
DesktopShell.revealInFileManager('/path/to/document.pdf')
const trashedPath = await DesktopShell.moveToTrash('/path/to/old.txt')
```

`openUrl`, `openPath` and `moveToTrash` report every failure as a rejected promise; `revealInFileManager` throws when the path does not exist.

`openUrl` accepts absolute URLs with any scheme except `file:`, and rejects strings without a scheme. Use `openPath` for local files. Any other scheme reaches the app registered for it, and `openPath` launches app bundles and scripts, so validate untrusted input (links from documents, messages or the network) before passing it to either: allow only the schemes and folders your app expects.

## App and system (`DesktopApp`)

Export: `DesktopApp`.

```ts
import { DesktopApp } from 'nitro-ui-desktop'

// macOS-only Dock and activation policy helpers
// Note: if your app uses DesktopNotifications (UNUserNotificationCenter), macOS may hide visual
// Dock badges until notification permission (which includes badge authorization) is granted.
DesktopApp.setDockBadge('2')
const badge = DesktopApp.getDockBadge()
const bounceId = DesktopApp.bounceDock('informational') // or 'critical'
DesktopApp.cancelBounceDock(bounceId)
DesktopApp.setActivationPolicy('regular') // 'regular' | 'accessory' | 'prohibited'
const policy = DesktopApp.getActivationPolicy()

// Window/app visibility and quit handling
DesktopApp.activate()
DesktopApp.setShouldQuitHandler(() => true) // return false to cancel quit
// Also: DesktopApp.hide(), DesktopApp.show(), DesktopApp.quit()

// Launch at login
const loginStatus = DesktopApp.getLaunchAtLoginStatus()
DesktopApp.setLaunchAtLogin(false)

// Single-instance lock
const isPrimary = DesktopApp.requestSingleInstanceLock('com.example.myapp.lock')
const secondSub = DesktopApp.onSecondInstance((args) => console.log('Args:', args))
// DesktopApp.releaseSingleInstanceLock()

// File and URL open events + recent documents
const filesSub = DesktopApp.onOpenFiles((paths) => console.log('Files:', paths))
const urlSub = DesktopApp.onOpenUrl((url) => console.log('URL:', url))
DesktopApp.addRecentDocument('/path/to/doc.md')
DesktopApp.clearRecentDocuments()

// Paths, locale, accessibility, accent color (packed 0xRRGGBBAA), displays, power events
const appData = DesktopApp.getPath('appData') // 'home' | 'desktop' | 'documents' | 'downloads' | 'temp' | 'appData' | 'cache' | 'logs'
const locale = DesktopApp.getLocale()
const languages = DesktopApp.getPreferredLanguages()
const reducedMotion = DesktopApp.isReducedMotionEnabled()
const accentRgba = DesktopApp.getAccentColor()
const screens = DesktopApp.getScreens()
const screenSub = DesktopApp.onScreensChanged((next) => console.log(next.length))
const powerSub = DesktopApp.onPowerEvent((event) => console.log(event))

secondSub.remove()
filesSub.remove()
urlSub.remove()
screenSub.remove()
powerSub.remove()
```

`requestSingleInstanceLock` takes a lock file in the user's temporary directory and returns `false` when another instance holds it, after sending that instance this process's arguments through a distributed notification. Any process in the same login session can post that notification, so treat the `onSecondInstance` arguments as untrusted input. In sandboxed apps macOS drops the arguments and the listener receives an empty array.

Files and URLs that arrive before the first `onOpenFiles` or `onOpenUrl` listener, such as the ones the app was launched with, are queued and delivered to the first listener after it is registered.

## Global shortcuts

Export: `DesktopShortcuts`.

Uses Carbon `RegisterEventHotKey`, so it works across apps without Accessibility permission. Accelerators must include one non-modifier key and may fail if reserved by macOS or already registered.

Accelerators are case-insensitive tokens joined by `+`. Valid modifiers: `Cmd`/`Command`/`Meta`/`Super`/`CmdOrCtrl`/`CommandOrControl`, `Ctrl`/`Control`, `Alt`/`Option`/`Opt`, `Shift`. Valid keys: `a`–`z`, `0`–`9`, `space`, `return`/`enter`, `tab`, `escape`/`esc`, `backspace` (⌫), `delete` (forward delete, ⌦), `up`, `down`, `left`, `right` (or `arrowUp` and so on), `home`, `end`, `pageUp`, `pageDown`, `f1`–`f20`, `-`/`minus`, `=`, `[`, `]`, `;`, `'`, `,`, `.`, `/`, `\`, `` ` ``. Menu shortcuts also accept `+`/`plus`, which has no fixed key and so cannot be a global shortcut.

```ts
import { DesktopShortcuts } from 'nitro-ui-desktop'

const id = DesktopShortcuts.register('CmdOrCtrl+Shift+K', () => {
  console.log('Global shortcut triggered')
})

console.log(DesktopShortcuts.isRegistered('CmdOrCtrl+Shift+K'))
DesktopShortcuts.unregister(id)
// Or clear all shortcuts registered by this app:
DesktopShortcuts.unregisterAll()
```

## View interactions and drag and drop

Exports: `useDesktopInteraction`, `attachDesktopInteraction`, `DesktopViewAttachment`.

Attach hover, pointer movement, secondary/middle clicks, cursors, tooltips, keyboard focus rings, key events, and drag-and-drop to any NitroUI `View`.

```tsx
import { useMemo, useRef, useState } from 'react'
import { useDesktopInteraction, type DesktopInteractionOptions } from 'nitro-ui-desktop'
import { Text, View, type ViewRef } from 'nitro-ui-renderer'

export function InteractiveCard() {
  const ref = useRef<ViewRef | null>(null)
  const [hovered, setHovered] = useState(false)

  const options = useMemo<DesktopInteractionOptions>(
    () => ({
      cursor: 'pointer',
      tooltip: 'Right-click or drop files here',
      focusable: true,
      showsFocusRing: true,
      acceptsDrop: true,
      dragSource: { text: 'Dragged card', files: [] },
      onHoverChange: (isHovered) => setHovered(isHovered),
      onPointerMove: (_x, _y) => {},
      onSecondaryClick: (event) => console.log('Right-click at', event.x, event.y),
      onMiddleClick: (event) => console.log('Middle-click at', event.x, event.y),
      onFocusChange: (focused) => console.log('Focused:', focused),
      onKeyDown: (event) => {
        console.log('Key down:', event.key)
        return true // handled
      },
      onKeyUp: (event) => console.log('Key up:', event.key),
      onDragHoverChange: (over) => console.log('Drag over:', over),
      onDrop: (event) => console.log('Dropped:', event.text, event.files),
      onDragStart: () => console.log('Drag started'),
      onDragEnd: (succeeded) => console.log('Drag ended:', succeeded),
    }),
    [],
  )

  useDesktopInteraction(ref, options)

  return (
    <View ref={ref} style={{ background: hovered ? '#dbeafe' : '#f1f5f9' }} layout={{ padding: 16 }}>
      <Text>Interactive desktop view</Text>
    </View>
  )
}
```

`useDesktopInteraction` attaches when the ref's view mounts, including later, conditional mounts, and only sends options that changed to native code, so inline options objects and callbacks are fine.

Key events: `key` is the character the key types without modifiers (`event.charactersIgnoringModifiers`, for example `'k'`, or a private-use character for function and arrow keys); `code` is the hardware key code (`NSEvent.keyCode`, the same for every keyboard layout). `meta` is Command and `alt` is Option.

Outside React hooks, use `attachDesktopInteraction(view, options)` (or `new DesktopViewAttachment(view, options)`), call `attachment.update(options)` as needed, `attachment.focus()` / `attachment.blur()`, and `attachment.detach()` when done.

## Native AppKit controls

All controls except `WindowToolbar` accept `SharedViewProps` (without `children`) and `size?: 'mini' | 'small' | 'regular' | 'large'`, `tooltip`, `accessibilityLabel`, and `disabled` (except `ProgressIndicator`, which has no `disabled` prop). `tintColor` is supported by `Button`, `SegmentedControl`, `Checkbox`, `RadioGroup`, `Slider`, `PopUpButton`, `DatePicker` (text color) and `SourceList` (icon color); `Switch` and `ProgressIndicator` always use the system accent color.

Controlled values: when the user changes a control, its callback receives the proposed value, and the control keeps showing the prop value unless you update it. Text fields (`ComboBox`, `SearchField`, and toolbar `search` items with `searchValue`) keep what the user types while they edit, so the caret and input-method composition are not disturbed; a value you never accept is reverted when editing ends. A value you set that differs from the field's text is written right away, even while the user edits. During input-method composition, `onValueChange` receives only committed text, not the marked text; a value you set while the user composes replaces the composed text when composition ends.

### `Button` (`NSButton`)

Variants: `'push'` (default), `'default'`, `'destructive'`, `'borderless'`, `'inline'`, `'glass'` (`NSButton.BezelStyle.glass` on macOS 26+, falls back to `'push'` on older macOS). Roles: `'normal'` or `'toggle'`.

```tsx
import { useState } from 'react'
import { Button } from 'nitro-ui-desktop'

export function ButtonsExample() {
  const [pinned, setPinned] = useState(false)
  return (
    <>
      <Button title="Save" variant="default" symbolName="checkmark" onPress={() => console.log('save')} />
      <Button title="Pin" role="toggle" pressed={pinned} onPressedChange={setPinned} />
    </>
  )
}
```

### `SegmentedControl` (`NSSegmentedControl`)

```tsx
import { useState } from 'react'
import { SegmentedControl } from 'nitro-ui-desktop'

export function SegmentedExample() {
  const [index, setIndex] = useState(0)
  return (
    <SegmentedControl
      segments={[
        { id: 'list', label: 'List', symbolName: 'list.bullet' },
        { id: 'grid', label: 'Grid', symbolName: 'square.grid.2x2' },
      ]}
      selectedIndex={index}
      trackingMode="selectOne" // 'selectOne' | 'selectAny' | 'momentary'
      onSelect={(nextIndex, _segmentId) => setIndex(nextIndex)}
    />
  )
}
```

For `trackingMode="selectAny"`, pass `selectedIndices` and `onSelectedIndicesChange`.

### `Switch` (`NSSwitch`)

```tsx
import { useState } from 'react'
import { Switch } from 'nitro-ui-desktop'

export function SwitchExample() {
  const [enabled, setEnabled] = useState(true)
  return <Switch value={enabled} onValueChange={setEnabled} accessibilityLabel="Auto-sync" />
}
```

### `Checkbox` (`NSButton` checkbox)

```tsx
import { useState } from 'react'
import { Checkbox } from 'nitro-ui-desktop'

export function CheckboxExample() {
  const [checked, setChecked] = useState(false)
  return <Checkbox label="Enable notifications" checked={checked} mixed={false} onChange={setChecked} />
}
```

### `RadioGroup` (`NSButton` radio group)

```tsx
import { useState } from 'react'
import { RadioGroup } from 'nitro-ui-desktop'

export function RadioExample() {
  const [selected, setSelected] = useState('auto')
  return (
    <RadioGroup
      options={[
        { id: 'auto', label: 'Automatic' },
        { id: 'light', label: 'Light' },
        { id: 'dark', label: 'Dark' },
      ]}
      selectedId={selected}
      orientation="vertical" // 'vertical' | 'horizontal'
      spacing={6}
      onSelect={setSelected}
    />
  )
}
```

### `Slider` (`NSSlider`)

```tsx
import { useState } from 'react'
import { Slider } from 'nitro-ui-desktop'

export function SliderExample() {
  const [volume, setVolume] = useState(50)
  return (
    <Slider
      value={volume}
      min={0}
      max={100}
      tickMarks={5}
      allowsTickMarkValuesOnly={false}
      continuous
      onValueChange={setVolume}
    />
  )
}
```

### `Stepper` (`NSStepper`)

```tsx
import { useState } from 'react'
import { Stepper } from 'nitro-ui-desktop'

export function StepperExample() {
  const [count, setCount] = useState(1)
  return <Stepper value={count} min={0} max={10} step={1} onValueChange={setCount} />
}
```

### `ProgressIndicator` (`NSProgressIndicator`)

```tsx
import { ProgressIndicator } from 'nitro-ui-desktop'

export function ProgressExample() {
  return (
    <>
      <ProgressIndicator variant="bar" value={65} min={0} max={100} />
      <ProgressIndicator variant="spinner" indeterminate size="small" />
    </>
  )
}
```

### `PopUpButton` (`NSPopUpButton`)

```tsx
import { useState } from 'react'
import { PopUpButton } from 'nitro-ui-desktop'

export function PopUpExample() {
  const [selectedId, setSelectedId] = useState('md')
  return (
    <PopUpButton
      options={[
        { id: 'md', label: 'Markdown' },
        { id: 'sep', label: '', isSeparator: true },
        { id: 'pdf', label: 'PDF', symbolName: 'doc.richtext' },
      ]}
      selectedId={selectedId}
      onSelect={(id) => setSelectedId(id)}
    />
  )
}
```

Set `pullsDown` to render as a pull-down action menu.

### `ComboBox` (`NSComboBox`)

```tsx
import { useState } from 'react'
import { ComboBox } from 'nitro-ui-desktop'

export function ComboBoxExample() {
  const [value, setValue] = useState('Draft')
  return (
    <ComboBox
      items={['Draft', 'In Review', 'Published']}
      value={value}
      placeholder="Status"
      completes
      editable
      onValueChange={setValue}
      onSubmit={(submitted) => console.log('Submitted:', submitted)}
    />
  )
}
```

### `SearchField` (`NSSearchField`)

```tsx
import { useState } from 'react'
import { SearchField } from 'nitro-ui-desktop'

export function SearchExample() {
  const [query, setQuery] = useState('')
  return (
    <SearchField
      value={query}
      placeholder="Filter items"
      onValueChange={setQuery}
      onSubmit={(text) => console.log('Search:', text)}
      onCancel={() => setQuery('')}
    />
  )
}
```

With `sendsWholeSearchString`, `onValueChange` fires when the user presses Return or clears the field instead of on every keystroke. Clicking the clear button calls `onValueChange('')` once and then `onCancel`; deleting the last character calls only `onValueChange('')`. A ref exposes `focus()` (`SearchFieldHandle`), which returns `false` when the field is not in a window.

### `DatePicker` (`NSDatePicker`)

`timestampMs`, `minTimestampMs`, and `maxTimestampMs` use Unix epoch milliseconds.

```tsx
import { useState } from 'react'
import { DatePicker } from 'nitro-ui-desktop'

export function DatePickerExample() {
  const [timestampMs, setTimestampMs] = useState(() => Date.now())
  return (
    <DatePicker
      timestampMs={timestampMs}
      mode="date" // 'date' | 'time' | 'dateAndTime'
      pickerStyle="field" // 'field' | 'graphical'
      onValueChange={setTimestampMs}
    />
  )
}
```

### `ColorWell` (`NSColorWell`)

`supportsAlpha` takes effect on macOS 14 and newer. `onColorChange` receives the packed unsigned 32-bit `0xRRGGBBAA` integer and a `#RRGGBBAA` hex string.

```tsx
import { useState } from 'react'
import { ColorWell } from 'nitro-ui-desktop'

export function ColorWellExample() {
  const [hex, setHex] = useState('#007affff')
  return (
    <ColorWell
      color={hex}
      wellStyle="minimal" // 'default' | 'minimal' | 'expanded'
      supportsAlpha
      onColorChange={(_rgba, nextHex) => setHex(nextHex)}
    />
  )
}
```

### `SourceList` (`NSOutlineView` `.sourceList`)

Uses a flat list of `SourceListItem` nodes linked by `parentId`.

```tsx
import { useState } from 'react'
import { SourceList, type SourceListItem } from 'nitro-ui-desktop'

const items: SourceListItem[] = [
  { id: 'sec-main', label: 'Workspace', isSection: true },
  { id: 'inbox', parentId: 'sec-main', label: 'Inbox', symbolName: 'tray', badge: '4' },
  { id: 'archive', parentId: 'sec-main', label: 'Archive', symbolName: 'archivebox' },
]

export function Sidebar() {
  const [selectedId, setSelectedId] = useState('inbox')
  return (
    <SourceList
      items={items}
      selectedId={selectedId}
      onSelect={setSelectedId}
      layout={{ flex: 1 }}
    />
  )
}
```

Also supports `expandedIds`, `onToggleExpand`, `reorderable`, `onReorder`, `contextMenuItems` (`FlatMenuItem[]`), and `onContextMenuAction`. `expandedIds` sets which groups are open when it changes and for groups added later; otherwise the list keeps the groups the user opened or closed, including when `items` changes.

### `WindowToolbar` (`NSToolbar`)

Mount `WindowToolbar` anywhere inside a window's React tree (it renders with zero layout size). It attaches to the enclosing window and cleans up on unmount.

```tsx
import { WindowToolbar, type ToolbarItemConfig } from 'nitro-ui-desktop'

const toolbarItems: ToolbarItemConfig[] = [
  { id: 'sidebar', kind: 'sidebarToggle', label: 'Sidebar', symbolName: 'sidebar.leading' },
  { id: 'sep', kind: 'sidebarTrackingSeparator' },
  { id: 'space', kind: 'flexibleSpace' },
  { id: 'search', kind: 'search', placeholder: 'Search' },
  { id: 'add', kind: 'button', label: 'New', symbolName: 'plus' },
]

export function AppToolbar({ onSearch }: { onSearch: (text: string) => void }) {
  return (
    <WindowToolbar
      title="Inbox"
      subtitle="4 unread"
      toolbarStyle="unified" // 'unified' | 'unifiedCompact' | 'expanded' | 'preference'
      displayMode="iconOnly" // 'iconOnly' | 'iconAndLabel' | 'labelOnly'
      items={toolbarItems}
      onItemPress={(id) => console.log('Pressed:', id)}
      onSearchChange={(_id, text) => onSearch(text)}
    />
  )
}
```

A `search` item without `searchValue` keeps whatever the user types, as in this example. Pass `searchValue` to control it: the field then shows only the values your `onSearchChange` accepts.

Supported `ToolbarItemKind` values: `'button'`, `'toggle'`, `'segmented'`, `'search'`, `'menu'`, `'sidebarToggle'`, `'sidebarTrackingSeparator'`, `'flexibleSpace'`, `'space'`. Additional callbacks: `onSegmentSelect`, `onSearchSubmit`, `onMenuSelect`, `onSidebarToggle`.
