import type { Image } from 'nitro-ui-renderer/hybrids'
import { assertDesktopSupported } from './platform'
import { NativeDesktopClipboard } from './specs/NativeDesktopClipboard.nitro'

export class DesktopClipboard {
  private readonly nativeClipboard: NativeDesktopClipboard

  /** Omit the name for the system clipboard. Only macOS supports named pasteboards. */
  constructor(pasteboardName?: string) {
    assertDesktopSupported('DesktopClipboard')
    this.nativeClipboard = new NativeDesktopClipboard(pasteboardName)
  }

  get changeCount(): number {
    return this.nativeClipboard.changeCount
  }

  getText(): string | undefined {
    return this.nativeClipboard.getText()
  }

  setText(text: string): void {
    this.nativeClipboard.setText(text)
  }

  getHtml(): string | undefined {
    return this.nativeClipboard.getHtml()
  }

  setHtml(html: string, fallbackText?: string): void {
    this.nativeClipboard.setHtml(html, fallbackText)
  }

  getImage(): Image | undefined {
    return this.nativeClipboard.getImage()
  }

  setImage(image: Image): void {
    this.nativeClipboard.setImage(image)
  }

  getFiles(): string[] {
    return this.nativeClipboard.getFiles()
  }

  setFiles(paths: string[]): void {
    this.nativeClipboard.setFiles(paths)
  }

  clear(): void {
    this.nativeClipboard.clear()
  }

  /**
   * Releases a named pasteboard for every app that uses the same name; don't use this object
   * afterwards. Throws for the general pasteboard and other system pasteboards.
   */
  release(): void {
    this.nativeClipboard.release()
  }
}

let sharedClipboard: DesktopClipboard | undefined

export function getDesktopClipboard(): DesktopClipboard {
  if (sharedClipboard === undefined) {
    sharedClipboard = new DesktopClipboard()
  }
  return sharedClipboard
}
