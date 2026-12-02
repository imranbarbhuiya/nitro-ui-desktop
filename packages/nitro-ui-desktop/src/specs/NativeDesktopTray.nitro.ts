import { iOS, type HybridObject } from 'nitro-core'
import type { Image } from 'nitro-ui-renderer/hybrids'
import type { FlatMenuItem, TrayClickButton, TrayOptions } from './DesktopTypes'

export * from '#nitro/NativeDesktopTray'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopTray' } })
export declare class NativeDesktopTray extends HybridObject {
  public constructor(options: TrayOptions)

  readonly isRemoved: boolean
  title: string
  tooltip: string

  setIconFromFile(path: string, isTemplate: boolean): void
  setIconFromImage(image: Image, isTemplate: boolean): void
  setIconFromSymbol(symbolName: string, isTemplate: boolean): void
  setMenu(items: FlatMenuItem[], onClick: (id: string) => void): void
  clearMenu(): void
  setOnClickListener(listener?: (button: TrayClickButton) => void): void
  remove(): void
}
