import { iOS, type HybridObject } from 'nitro-core'

export * from '#nitro/NativeDesktopShortcuts'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopShortcuts' } })
export declare class NativeDesktopShortcuts extends HybridObject {
  // Named `registerShortcut` rather than `register` to work around Nitrogen emitting
  // unescaped C++ keyword `register` in generated Swift/C++ bridge headers.
  static registerShortcut(accelerator: string, onTrigger: () => void): string
  static unregisterShortcut(id: string): void
  static unregisterAll(): void
  static isRegistered(accelerator: string): boolean
}
