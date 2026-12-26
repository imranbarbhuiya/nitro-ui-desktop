import { assertDesktopSupported } from './platform'
import { NativeDesktopShell } from './specs/NativeDesktopShell.nitro'

export const DesktopShell = {
  /**
   * Opens a URL with its default handler. Rejects `file:` URLs (use {@linkcode openPath}) and
   * strings without a scheme. Windows also rejects shell and search URLs. Validate untrusted
   * input first because a registered handler may launch an app.
   */
  async openUrl(url: string): Promise<boolean> {
    assertDesktopSupported('DesktopShell.openUrl')
    return NativeDesktopShell.openUrl(url)
  },

  /**
   * Opens a file or folder with its default app. Opening an app bundle or script launches it,
   * so validate untrusted paths first. Rejects when the path does not exist.
   */
  async openPath(path: string): Promise<boolean> {
    assertDesktopSupported('DesktopShell.openPath')
    return NativeDesktopShell.openPath(path)
  },

  /** Selects the path in Finder or File Explorer. Throws when the path does not exist. */
  revealInFileManager(path: string): void {
    assertDesktopSupported('DesktopShell.revealInFileManager')
    NativeDesktopShell.revealInFileManager(path)
  },

  /** Moves the path to the Trash or Recycle Bin. Windows returns an empty string if no recycled path is available. */
  async moveToTrash(path: string): Promise<string> {
    assertDesktopSupported('DesktopShell.moveToTrash')
    return NativeDesktopShell.moveToTrash(path)
  },
}
