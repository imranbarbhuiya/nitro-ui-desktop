import { assertDesktopSupported } from './platform'
import { NativeDesktopShell } from './specs/NativeDesktopShell.nitro'

export const DesktopShell = {
  openUrl(url: string): Promise<boolean> {
    assertDesktopSupported('DesktopShell.openUrl')
    return NativeDesktopShell.openUrl(url)
  },

  openPath(path: string): Promise<boolean> {
    assertDesktopSupported('DesktopShell.openPath')
    return NativeDesktopShell.openPath(path)
  },

  revealInFileManager(path: string): void {
    assertDesktopSupported('DesktopShell.revealInFileManager')
    NativeDesktopShell.revealInFileManager(path)
  },

  moveToTrash(path: string): Promise<string> {
    assertDesktopSupported('DesktopShell.moveToTrash')
    return NativeDesktopShell.moveToTrash(path)
  },
}
