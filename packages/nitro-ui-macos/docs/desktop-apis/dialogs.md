# Dialogs

Ask people to choose files to open, pick where to save, or answer a question, with the standard macOS panels.

`DesktopDialog` shows `NSOpenPanel`, `NSSavePanel`, and `NSAlert`. Each call returns a `Promise` that resolves when the person closes the panel. Canceling resolves the promise; it doesn't reject it.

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

To choose a folder instead of files:

```ts
const { canceled, paths } = await DesktopDialog.showOpenDialog({
  canChooseFiles: false,
  canChooseDirectories: true,
  defaultPath: DesktopApp.getPath('documents'),
})
```

`filters` limit which files can be chosen, by extension. Extensions are written without the dot; a leading dot is removed. `*` and empty strings are ignored. The `name` of a filter isn't shown on macOS, so you can merge several filters into one list.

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

The save panel asks before replacing an existing file. `path` is the full path the person chose; your code writes the file.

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

`buttonIndex` is the position in `buttons` of the button the person clicked. The first button is the default button, which Return activates. A button titled `Cancel` responds to Escape. Without `buttons`, the alert has one OK button.

`style` sets the icon: `'info'` (default) and `'warning'` show the app icon, and `'critical'` adds a caution symbol. Use `'critical'` for actions that destroy data.

## Attach to a window

Pass `parentWindow` to show the dialog as a sheet attached to a window you opened with [`createDesktopWindow`](windows.md). Pass `parentView`, any view, to attach it to the window showing that view, such as the app's first window. The rest of the app stays usable while the sheet is open.

```tsx
function ExportButton({ win }: { win: DesktopWindow }) {
  return (
    <Button
      title="Export…"
      onPress={async () => {
        const result = await DesktopDialog.showSaveDialog({ defaultFileName: 'Notes.md', parentWindow: win })
        if (!result.canceled && result.path) await exportTo(result.path)
      }}
    />
  )
}
```

To attach a dialog to the main window, pass a ref to a view inside it:

```tsx
import { useRef } from 'react'
import { Button, DesktopDialog } from 'nitro-ui-desktop'
import { View, type ViewRef } from 'nitro-ui-renderer'

export function ImportBar() {
  const ref = useRef<ViewRef | null>(null)
  return (
    <View ref={ref} layout={{ flexDirection: 'row', padding: 12 }}>
      <Button
        title="Import…"
        onPress={async () => {
          const result = await DesktopDialog.showOpenDialog({ parentView: ref.current ?? undefined })
          if (!result.canceled) console.log(result.paths)
        }}
      />
    </View>
  )
}
```

Without `parentWindow` or `parentView`:

- Open and save panels open as their own window. They don't block the app.
- Message boxes are app-modal: JavaScript doesn't run and the rest of the app doesn't respond until the alert closes.

Closing a window ends its sheet. An open or save panel resolves as canceled, and a message box resolves with `buttonIndex: -1`.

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
| `parentWindow` | `DesktopWindow` | Attaches the dialog as a sheet to this window. |
| `parentView` | `ViewSpec` | Attaches the dialog as a sheet to the window showing this view, such as the main window. |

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
| `message` | `string` | None | Text shown at the top of the panel. |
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
| `message` | `string` | None | Text shown at the top of the panel. |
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
| `buttons` | `string[]` | `['OK']` | Button titles, from right to left. The first is the default button. |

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
