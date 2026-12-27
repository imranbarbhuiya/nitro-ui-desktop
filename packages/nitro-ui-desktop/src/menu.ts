import type { ViewSpec } from 'nitro-ui-renderer'
import { assertDesktopSupported, assertMacOSSupported } from './platform'
import type { FlatMenuItem, MenuItemRole, MenuItemType } from './specs/DesktopTypes'
import { NativeDesktopMenu } from './specs/NativeDesktopMenu.nitro'

export interface MenuItem {
  id?: string
  type?: MenuItemType
  label?: string
  role?: MenuItemRole
  /**
   * Platform-neutral accelerator, e.g. `'CmdOrCtrl+S'`, `'CmdOrCtrl+Shift+Z'`, `'Alt+K'`.
   * An empty string means no shortcut, also for a role that has a default one (such as `'quit'`).
   * An unknown key makes the menu call throw.
   */
  shortcut?: string
  enabled?: boolean
  checked?: boolean
  submenu?: MenuItem[]
  onClick?: () => void
}

export interface FlattenedMenu {
  items: FlatMenuItem[]
  callbacks: Map<string, () => void>
}

export function flattenMenuItems(items: readonly MenuItem[]): FlattenedMenu {
  const flat: FlatMenuItem[] = []
  const callbacks = new Map<string, () => void>()
  // Callers can choose IDs such as "menu-item-1", including on items visited later.
  const reserved = new Set<string>()
  function reserveIds(list: readonly MenuItem[]): void {
    for (const item of list) {
      if (item.id) reserved.add(item.id)
      if (item.submenu) reserveIds(item.submenu)
    }
  }
  reserveIds(items)
  let autoIdCounter = 0

  function visit(list: readonly MenuItem[], parentId: string | undefined): void {
    for (const item of list) {
      autoIdCounter += 1
      let id = item.id
      if (!id) {
        while (reserved.has(`menu-item-${autoIdCounter}`)) autoIdCounter++
        id = `menu-item-${autoIdCounter}`
      }
      let type: MenuItemType
      if (item.type !== undefined) {
        type = item.type
      } else if (item.submenu !== undefined) {
        type = 'submenu'
      } else {
        type = 'normal'
      }

      if (item.onClick !== undefined) {
        callbacks.set(id, item.onClick)
      }

      flat.push({
        id: id,
        parentId: parentId,
        type: type,
        label: item.label,
        role: item.role,
        shortcut: item.shortcut,
        enabled: item.enabled,
        checked: item.checked,
      })

      if (item.submenu !== undefined && item.submenu.length > 0) {
        visit(item.submenu, id)
      }
    }
  }

  visit(items, undefined)
  return { items: flat, callbacks: callbacks }
}

export interface SetApplicationMenuOptions {
  /**
   * When `true` (default), preserves/merges the standard Edit menu (Undo/Redo/Cut/Copy/Paste/Delete/Select All)
   * if the declared menu bar does not already include an Edit menu.
   */
  mergeDefaultEditMenu?: boolean
}

export const DesktopMenu = {
  setApplicationMenu(items: readonly MenuItem[], options?: SetApplicationMenuOptions): void {
    assertDesktopSupported('DesktopMenu.setApplicationMenu')
    const flattened = flattenMenuItems(items)
    const mergeEdit = options?.mergeDefaultEditMenu ?? true
    NativeDesktopMenu.setApplicationMenu(flattened.items, mergeEdit, (id: string) => {
      flattened.callbacks.get(id)?.()
    })
  },

  /** Restores the host's default application menu captured before the first `setApplicationMenu` call. */
  resetApplicationMenu(): void {
    assertDesktopSupported('DesktopMenu.resetApplicationMenu')
    NativeDesktopMenu.resetApplicationMenu()
  },

  updateMenuItem(
    id: string,
    patch: { label?: string; enabled?: boolean; checked?: boolean },
  ): boolean {
    assertDesktopSupported('DesktopMenu.updateMenuItem')
    return NativeDesktopMenu.updateMenuItem(id, patch.label, patch.enabled, patch.checked)
  },

  showContextMenu(
    items: readonly MenuItem[],
    location: { x: number; y: number; view?: ViewSpec },
  ): void {
    assertDesktopSupported('DesktopMenu.showContextMenu')
    const flattened = flattenMenuItems(items)
    NativeDesktopMenu.showContextMenu(
      flattened.items,
      location.x,
      location.y,
      location.view,
      (id: string) => {
        flattened.callbacks.get(id)?.()
      },
    )
  },

  /** macOS-only: sets the application Dock context menu. Throws on unsupported platforms. */
  setDockMenu(items: readonly MenuItem[]): void {
    assertMacOSSupported('DesktopMenu.setDockMenu')
    const flattened = flattenMenuItems(items)
    NativeDesktopMenu.setDockMenu(flattened.items, (id: string) => {
      flattened.callbacks.get(id)?.()
    })
  },

  /** macOS-only: clears the application Dock context menu. Throws on unsupported platforms. */
  clearDockMenu(): void {
    assertMacOSSupported('DesktopMenu.clearDockMenu')
    NativeDesktopMenu.clearDockMenu()
  },
}
