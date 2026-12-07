# Clipboard

Read and write plain text, HTML, images, and file references on the system clipboard or on a private pasteboard.

`DesktopClipboard` wraps an `NSPasteboard`. `getDesktopClipboard()` returns one shared instance for the general pasteboard, the one Cmd+C and Cmd+V use.

## Copy and paste text

```ts
import { getDesktopClipboard, isDesktopSupported } from 'nitro-ui-desktop'

export function copyNoteLink(noteId: string) {
  if (!isDesktopSupported()) return
  getDesktopClipboard().setText(`fieldnotes://note/${noteId}`)
}

export function pastedText(): string {
  if (!isDesktopSupported()) return ''
  return getDesktopClipboard().getText() ?? ''
}
```

Every `set` call clears the clipboard first, so the new value replaces everything that was there. `get` calls return `undefined` (or an empty array for files) when the clipboard holds nothing of that kind.

## HTML with a plain-text fallback

Apps that paste rich text read the HTML; apps that only take plain text read the fallback. Pass a fallback so pasting into a plain-text field still works:

```ts
const clipboard = getDesktopClipboard()
clipboard.setHtml('<p><strong>Heron</strong> at the north pond</p>', 'Heron at the north pond')

const html = clipboard.getHtml() // '<p><strong>Heron</strong> ...'
const text = clipboard.getText() // 'Heron at the north pond'
```

## Images

`getImage()` reads PNG, then TIFF, then any other image type macOS can read. `setImage` writes PNG and TIFF. Both use the `Image` type from `nitro-ui-renderer/hybrids`, the same image objects NitroUI's `Image` view displays.

```ts
const image = clipboard.getImage()
if (image !== undefined) {
  attachImage(image)
}
```

## Files

`setFiles` puts file references on the clipboard, like copying files in Finder. Pasting in Finder copies the files. `getFiles` returns the paths of copied files.

```ts
clipboard.setFiles(['/Users/me/Documents/Walk notes.md'])
const paths = clipboard.getFiles() // ['/Users/me/Documents/Walk notes.md']
```

## Detect changes

macOS has no clipboard change event. Read `changeCount` and compare it with the value you saw last; it increases whenever any app changes the clipboard.

```ts
let lastCount = clipboard.changeCount

setInterval(() => {
  if (clipboard.changeCount !== lastCount) {
    lastCount = clipboard.changeCount
    refreshPasteButton()
  }
}, 1000)
```

## Private pasteboards

Pass a name to the constructor to use a named pasteboard. Use it for drag data or an internal clipboard that shouldn't replace what people copied:

```ts
import { DesktopClipboard } from 'nitro-ui-desktop'

const scratch = new DesktopClipboard('com.example.fieldnotes.scratch')
scratch.setText('Draft paragraph')

// Later, when nothing needs it anymore:
scratch.release()
```

A named pasteboard is shared by every `DesktopClipboard`, and every app, that uses the same name, so pick a name unique to your app. It stays until you call `release()`, which releases it for all of them; don't use the object afterwards. An empty name means the general pasteboard. The general pasteboard and other system pasteboards can't be released: `release()` throws `'<name>' is a system pasteboard and cannot be released.`

## On iOS and Android

The constructor and `getDesktopClipboard()` throw when `isDesktopSupported()` is `false`.

## Types

```ts
function getDesktopClipboard(): DesktopClipboard

class DesktopClipboard {
  constructor(pasteboardName?: string)

  readonly changeCount: number

  getText(): string | undefined
  setText(text: string): void
  getHtml(): string | undefined
  setHtml(html: string, fallbackText?: string): void
  getImage(): Image | undefined
  setImage(image: Image): void
  getFiles(): string[]
  setFiles(paths: string[]): void
  clear(): void
  release(): void
}
```

| Member | Description |
| --- | --- |
| `constructor(pasteboardName)` | Leave out the name for the general pasteboard. |
| `changeCount` | Increases each time the pasteboard's contents change. |
| `getText()`, `setText(text)` | Plain text. |
| `getHtml()`, `setHtml(html, fallbackText)` | HTML, with optional plain text written next to it. |
| `getImage()`, `setImage(image)` | An image. |
| `getFiles()`, `setFiles(paths)` | Absolute file paths. `setFiles` throws `Failed to write file URLs to clipboard.` when macOS rejects them. |
| `clear()` | Remove everything. |
| `release()` | Release a named pasteboard for every app that uses the name. Throws for system pasteboards. |
