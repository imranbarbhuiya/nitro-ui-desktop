import { iOS, type HybridObject } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { FlatMenuItem } from './DesktopTypes'

export * from '#nitro/NativeDesktopMenu'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopMenu' } })
export declare class NativeDesktopMenu extends HybridObject {
  static setApplicationMenu(
    items: FlatMenuItem[],
    mergeDefaultEditMenu: boolean,
    onClick: (id: string) => void,
  ): void

  static resetApplicationMenu(): void

  static updateMenuItem(
    id: string,
    label?: string,
    enabled?: boolean,
    checked?: boolean,
  ): boolean

  static showContextMenu(
    items: FlatMenuItem[],
    x: number,
    y: number,
    view: View | undefined,
    onClick: (id: string) => void,
  ): void

  static setDockMenu(items: FlatMenuItem[], onClick: (id: string) => void): void
  static clearDockMenu(): void
}
