# Shell

Open URLs and files in their default apps, show files in Finder, and move files to the Trash.

`DesktopShell` calls `NSWorkspace` and `FileManager`. Use it for links in your UI, for opening exported files, and for deleting files in a way people can undo.

## Open a URL or a file

```ts
import { DesktopShell, isDesktopSupported } from 'nitro-ui-desktop'

export async function openHelp() {
  if (!isDesktopSupported()) return
  await DesktopShell.openUrl('https://example.com/help')
}

export async function openExport(path: string) {
  const opened = await DesktopShell.openPath(path)
  if (!opened) console.warn(`No app could open ${path}`)
}
```

`openUrl` opens the URL with the app registered for its scheme: the default browser for `https:`, Mail for `mailto:`, and so on. It accepts absolute URLs with any scheme except `file:`; use `openPath` for local files. `openPath` opens a file in its default app, or a folder in Finder. Both resolve to `true` when macOS opened it and `false` otherwise.

### Validate untrusted input

Any scheme other than `file:` reaches the app registered for it, and `openPath` launches app bundles and scripts. Apps built with `nitro-ui-macos` aren't sandboxed unless you add the App Sandbox entitlement, so those handlers run with your user's privileges. Before passing links from documents, messages, or the network, allow only the schemes and folders your app expects:

```ts
import { DesktopShell } from 'nitro-ui-desktop'

const allowedSchemes = new Set(['https:', 'mailto:'])

export async function openUntrustedLink(href: string) {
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

## Show a file in Finder

```ts
DesktopShell.revealInFileManager('/Users/me/Downloads/Walk notes.md')
```

Finder opens the enclosing folder with the file selected.

## Move a file to the Trash

```ts
const trashedPath = await DesktopShell.moveToTrash('/Users/me/Documents/old-draft.md')
```

The promise resolves with the file's new path inside the Trash, so you can offer to put it back. It rejects with the system's error when the file can't be moved, for example because it's on a volume without a Trash.

## Errors

`openUrl`, `openPath`, and `moveToTrash` report every failure as a rejected promise, so `await` them inside `try`. `revealInFileManager` throws.

```text
DesktopShell.openUrl needs an absolute URL with a scheme, such as 'https://example.com' (got '<url>').
DesktopShell.openUrl does not open file: URLs. Use DesktopShell.openPath for local files.
Path does not exist: '<path>'.
```

`openUrl` needs a URL with a scheme, such as `https://example.com` rather than `example.com`. `openPath`, `revealInFileManager`, and `moveToTrash` need a path that exists. Paths are absolute file system paths; `~` isn't expanded. Use [`DesktopApp.getPath`](app.md#system-paths) to build them.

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
