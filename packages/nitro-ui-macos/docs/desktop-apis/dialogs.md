# Dialogs

Use native macOS and Windows dialogs to open files, choose a save location or ask a question.

`DesktopDialog` uses the system file pickers and message boxes on Windows and `NSOpenPanel`, `NSSavePanel` and `NSAlert` on macOS. Canceling resolves the promise. Invalid Windows options reject it.

## Open files

```ts
import { DesktopDialog } from 'nitro-ui-desktop'

export async function importNotes(): Promise<string[]> {
  const result = await DesktopDialog.showOpenDialog({
    title: 'Import notes',
    message: 'Choose Markdown files to import.',
    allowsMultipleSelection: true,
    filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
  })
  return result.canceled ? [] : result.paths
}
```

Windows requires exactly one of `canChooseFiles` and `canChooseDirectories` to be true. Files are the default. To choose folders on either platform, set both options explicitly.

```ts
const { canceled, paths } = await DesktopDialog.showOpenDialog({
  canChooseFiles: false,
  canChooseDirectories: true,
  defaultPath: DesktopApp.getPath('documents'),
})
```

Write extensions without a dot. Both platforms strip a leading dot and ignore `*` and empty strings. Windows lists the named filters in the file type menu and ignores them when choosing folders. macOS combines the extensions and ignores the filter names.

For both Open and Save on Windows, `defaultPath` must be an absolute path to an existing local folder.

## Save a file

```ts
const result = await DesktopDialog.showSaveDialog({
  title: 'Export note',
  defaultFileName: 'Walk notes.md',
  defaultPath: DesktopApp.getPath('documents'),
  filters: [{ name: 'Markdown', extensions: ['md'] }],
})

if (!result.canceled && result.path !== undefined) {
  await writeNote(result.path)
}
```

Windows expects a file name without a directory in `defaultFileName` and uses the first filter extension as the default. Both platforms ask before replacing an existing file. The dialog returns the full `path` and your code writes the file. Canceling leaves `path` undefined.

## Ask a question

```ts
const { buttonIndex } = await DesktopDialog.showMessageBox({
  title: 'Delete this note?',
  message: 'You can’t undo this action.',
  style: 'warning',
  buttons: ['Delete', 'Cancel'],
})

if (buttonIndex === 0) deleteNote()
```

`buttonIndex` is the zero-based position in `buttons`. The first button is the default. Omitting `buttons` or passing an empty array gives you one OK button. A button titled `Cancel` responds to Escape. On Windows, Escape or the close button returns the index of the first `Cancel` button, or `-1` if there isn't one.

On Windows, `'info'` (the default) has no icon. `'warning'` and `'critical'` use the warning and error icons. On macOS, `'info'` and `'warning'` show the app icon and `'critical'` adds a caution symbol.

## Attach to a window

Pass a window opened with [`createDesktopWindow`](windows.md) as `parentWindow`. The dialog is a sheet on macOS and a modal window on Windows. Closing the parent cancels open and save dialogs and returns `buttonIndex: -1` for a message box.

```ts
async function exportNote(win: DesktopWindow) {
  const result = await DesktopDialog.showSaveDialog({ defaultFileName: 'Notes.md', parentWindow: win })
  if (!result.canceled && result.path) await exportTo(result.path)
}
```

To use the window containing a mounted view, including the main window, pass the view as `parentView`.

```tsx
import { useMemo, useRef } from 'react'
import { DesktopDialog } from 'nitro-ui-desktop'
import { TapGestureRecognizer, Text, View, type ViewRef } from 'nitro-ui-renderer'

export function ImportBar() {
  const ref = useRef<ViewRef | null>(null)
  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = async () => {
      if (!ref.current) return
      const result = await DesktopDialog.showOpenDialog({ parentView: ref.current })
      if (!result.canceled) console.log(result.paths)
    }
    return [tap]
  }, [])

  return (
    <View ref={ref} gestureRecognizers={gestures} layout={{ padding: 12 }}>
      <Text>Import…</Text>
    </View>
  )
}
```

Windows shows one dialog at a time. `parentWindow` takes precedence over `parentView`. A closed parent or a view outside a window rejects the request. Closing the parent while a dialog is queued cancels it before it appears.

Without a parent, Windows opens an independent dialog. On macOS, open and save panels leave the app usable, while a message box blocks JavaScript and the rest of the app until it closes.

## On iOS and Android

Every `DesktopDialog` call throws when `isDesktopSupported()` is `false`.

## Types

```ts
const DesktopDialog: {
  showOpenDialog(params?: OpenDialogParams): Promise<OpenDialogResult>
  showSaveDialog(params?: SaveDialogParams): Promise<SaveDialogResult>
  showMessageBox(params: MessageBoxParams): Promise<MessageBoxResult>
}
```

```ts
interface DialogParent {
  parentWindow?: DesktopWindow
  parentView?: ViewSpec
}

interface OpenDialogParams extends OpenDialogOptions, DialogParent {}

interface SaveDialogParams extends SaveDialogOptions, DialogParent {}

interface MessageBoxParams extends MessageBoxOptions, DialogParent {}
```

| Field | Type | Description |
| --- | --- | --- |
| `parentWindow` | `DesktopWindow` | Use this window as the parent. |
| `parentView` | `ViewSpec` | Use the window showing this view as the parent. |

Without either, the dialog opens on its own. See [Attach to a window](#attach-to-a-window).

```ts
type OpenDialogOptions = {
  title?: string
  message?: string
  defaultPath?: string
  canChooseFiles?: boolean
  canChooseDirectories?: boolean
  allowsMultipleSelection?: boolean
  filters?: FileFilter[]
}
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `title` | `string` | System default | Panel title. |
| `message` | `string` | None | Additional text in the dialog. |
| `defaultPath` | `string` | Last folder used | Folder the panel opens in. |
| `canChooseFiles` | `boolean` | `true` | Whether files can be chosen. |
| `canChooseDirectories` | `boolean` | `false` | Whether folders can be chosen. |
| `allowsMultipleSelection` | `boolean` | `false` | Whether several items can be chosen. |
| `filters` | `FileFilter[]` | All files | Allowed file extensions. |

```ts
type OpenDialogResult = {
  canceled: boolean
  paths: string[]
}
```

`paths` holds absolute paths, and is empty when `canceled` is `true`.

```ts
type SaveDialogOptions = {
  title?: string
  message?: string
  defaultPath?: string
  defaultFileName?: string
  filters?: FileFilter[]
}
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `title` | `string` | System default | Panel title. |
| `message` | `string` | None | Additional text in the dialog. |
| `defaultPath` | `string` | Last folder used | Folder the panel opens in. |
| `defaultFileName` | `string` | None | File name filled in. |
| `filters` | `FileFilter[]` | Any type | Allowed file extensions. |

```ts
type SaveDialogResult = {
  canceled: boolean
  path?: string
}
```

```ts
type MessageBoxOptions = {
  title: string
  message?: string
  style?: MessageBoxStyle
  buttons?: string[]
}
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `title` | `string` | Required | Bold message text. |
| `message` | `string` | None | Smaller informative text under the title. |
| `style` | `MessageBoxStyle` | `'info'` | Alert style. |
| `buttons` | `string[]` | `['OK']` | Button titles in index order. The first is the default button. |

```ts
type MessageBoxResult = {
  buttonIndex: number
}

type MessageBoxStyle = 'info' | 'warning' | 'critical'

type FileFilter = {
  name: string
  extensions: string[]
}
```
