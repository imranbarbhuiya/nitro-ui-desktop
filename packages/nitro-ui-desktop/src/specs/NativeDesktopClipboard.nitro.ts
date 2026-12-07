import { iOS, type HybridObject } from 'nitro-core'
import type { Image } from 'nitro-ui-renderer/hybrids'

export * from '#nitro/NativeDesktopClipboard'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopClipboard' } })
export declare class NativeDesktopClipboard extends HybridObject {
  public constructor(pasteboardName?: string)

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
