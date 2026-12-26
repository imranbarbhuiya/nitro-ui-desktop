# Shell

Use `DesktopShell` on macOS and Windows to open links and exported files, select items in the file manager, or move them to the Trash or Recycle Bin.

## Open a URL or a file

```ts
import { DesktopShell, isDesktopSupported } from 'nitro-ui-desktop'

export async function openHelp() {
  if (!isDesktopSupported()) return
  await DesktopShell.openUrl('https://example.com/help')
}

export async function openExport(path: string) {
  if (!isDesktopSupported()) return
  const opened = await DesktopShell.openPath(path)
  if (!opened) console.warn(`No app could open ${path}`)
}
```

`openUrl` opens an absolute URL in the registered app, such as the default browser for `https:`. Both platforms reject `file:` URLs. Use `openPath` to open a file in its default app or a folder in Finder or File Explorer. Both methods return `true` when the system accepts the request and can return `false` when no app opens it.

Windows applies the same URL checks as `Linking.openURL`. It rejects `shell:`, known dangerous system schemes, `mailto:` attachments and URLs with raw quotes, spaces or control characters. An elevated app hands paths and `http:`, `https:` and `mailto:` URLs to Explorer. Other schemes are unavailable when elevated. In this case `true` means Explorer accepted the request.

### Validate untrusted input

Custom schemes can launch other apps, and `openPath` can start programs and scripts. For links and paths from documents, messages or the network, allow only the schemes and folders your app expects.

```ts
import { DesktopShell, isDesktopSupported } from 'nitro-ui-desktop'

const allowedSchemes = new Set(['https:', 'mailto:'])

export async function openUntrustedLink(href: string) {
  if (!isDesktopSupported()) return
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return
  }
  if (!allowedSchemes.has(url.protocol)) return
  await DesktopShell.openUrl(url.toString())
}
```

## Show a file in the file manager

```ts
DesktopShell.revealInFileManager(exportPath)
```

Finder or File Explorer opens the enclosing folder with the file selected.

## Move a file to the Trash or Recycle Bin

```ts
const trashedPath = await DesktopShell.moveToTrash(draftPath)
```

The promise resolves with the item's new path, or an empty string if the system supplies no path. It rejects when the move fails. Windows accepts only files and folders on local fixed drives and refuses a direct delete when recycling is unavailable.

## Errors

`openUrl`, `openPath` and `moveToTrash` reject invalid input, so `await` them inside `try`. `revealInFileManager` throws. For example, on macOS you may see

```text
DesktopShell.openUrl needs an absolute URL with a scheme, such as 'https://example.com' (got '<url>').
DesktopShell.openUrl does not open file: URLs. Use DesktopShell.openPath for local files.
Path does not exist: '<path>'.
```

`openPath`, `revealInFileManager` and `moveToTrash` need an existing absolute file system path. Windows requires a local drive path such as `C:\Documents\notes.txt`. Network drives, UNC paths and device names are rejected. Neither platform expands `~`. Use [`DesktopApp.getPath`](app.md#system-paths) to build paths.

## On iOS and Android

When `isDesktopSupported()` is `false`, `openUrl`, `openPath`, and `moveToTrash` return a rejected promise, and `revealInFileManager` throws.

## Types

```ts
const DesktopShell: {
  openUrl(url: string): Promise<boolean>
  openPath(path: string): Promise<boolean>
  revealInFileManager(path: string): void
  moveToTrash(path: string): Promise<string>
}
```
