import { iOS, type HybridObject } from 'nitro-core'

export * from '#nitro/NativeDesktopShell'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopShell' } })
export declare class NativeDesktopShell extends HybridObject {
  static openUrl(url: string): Promise<boolean>
  static openPath(path: string): Promise<boolean>
  static revealInFileManager(path: string): void
  static moveToTrash(path: string): Promise<string>
}
