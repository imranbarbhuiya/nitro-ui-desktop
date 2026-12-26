import { assertDesktopSupported } from './platform'
import { NativeDesktopShortcuts } from './specs/NativeDesktopShortcuts.nitro'

export const DesktopShortcuts = {
  /**
   * Registers a system-wide keyboard shortcut without requiring Accessibility permission.
   * Requires a non-modifier key. On Windows, CmdOrCtrl maps to Control and F12 is reserved.
   * Returns a registration ID for {@linkcode unregister}.
   */
  register(accelerator: string, onTrigger: () => void): string {
    assertDesktopSupported('DesktopShortcuts.register')
    return NativeDesktopShortcuts.registerShortcut(accelerator, onTrigger)
  },

  unregister(id: string): void {
    assertDesktopSupported('DesktopShortcuts.unregister')
    NativeDesktopShortcuts.unregisterShortcut(id)
  },

  unregisterAll(): void {
    assertDesktopSupported('DesktopShortcuts.unregisterAll')
    NativeDesktopShortcuts.unregisterAll()
  },

  isRegistered(accelerator: string): boolean {
    assertDesktopSupported('DesktopShortcuts.isRegistered')
    return NativeDesktopShortcuts.isRegistered(accelerator)
  },
}
