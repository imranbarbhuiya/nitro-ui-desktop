import type { Image } from 'nitro-ui-renderer/hybrids'
import { flattenMenuItems, type MenuItem } from './menu'
import { assertDesktopSupported, assertMacOSSupported } from './platform'
import type { TrayClickButton, TrayOptions } from './specs/DesktopTypes'
import { NativeDesktopTray } from './specs/NativeDesktopTray.nitro'

export class DesktopTray {
  private readonly nativeTray: NativeDesktopTray

  constructor(options: TrayOptions = {}) {
    assertDesktopSupported('DesktopTray')
    this.nativeTray = new NativeDesktopTray(options)
  }

  get isRemoved(): boolean {
    return this.nativeTray.isRemoved
  }

  get title(): string {
    return this.nativeTray.title
  }

  set title(value: string) {
    this.nativeTray.title = value
  }

  get tooltip(): string {
    return this.nativeTray.tooltip
  }

  set tooltip(value: string) {
    this.nativeTray.tooltip = value
  }

  setIconFromFile(path: string, isTemplate: boolean = true): void {
    this.nativeTray.setIconFromFile(path, isTemplate)
  }

  setIconFromImage(image: Image, isTemplate: boolean = true): void {
    this.nativeTray.setIconFromImage(image, isTemplate)
  }

  /** macOS-only: sets the status item icon from a system symbol name. */
  setIconFromSymbol(symbolName: string, isTemplate: boolean = true): void {
    assertMacOSSupported('DesktopTray.setIconFromSymbol')
    this.nativeTray.setIconFromSymbol(symbolName, isTemplate)
  }

  setMenu(items: readonly MenuItem[]): void {
    const flattened = flattenMenuItems(items)
    this.nativeTray.setMenu(flattened.items, (id: string) => {
      flattened.callbacks.get(id)?.()
    })
  }

  clearMenu(): void {
    this.nativeTray.clearMenu()
  }

  setOnClick(listener?: (button: TrayClickButton) => void): void {
    this.nativeTray.setOnClickListener(listener)
  }

  remove(): void {
    this.nativeTray.remove()
  }
}
