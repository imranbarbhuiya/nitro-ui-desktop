import { iOS, type HybridObject } from 'nitro-core'
import type {
  MessageBoxOptions,
  MessageBoxResult,
  OpenDialogOptions,
  OpenDialogResult,
  SaveDialogOptions,
  SaveDialogResult,
} from './DesktopTypes'
import type { NativeDesktopWindow } from './NativeDesktopWindow.nitro'

export * from '#nitro/NativeDesktopDialog'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopDialog' } })
export declare class NativeDesktopDialog extends HybridObject {
  static showOpenDialog(
    options: OpenDialogOptions,
    parentWindow?: NativeDesktopWindow,
  ): Promise<OpenDialogResult>

  static showSaveDialog(
    options: SaveDialogOptions,
    parentWindow?: NativeDesktopWindow,
  ): Promise<SaveDialogResult>

  static showMessageBox(
    options: MessageBoxOptions,
    parentWindow?: NativeDesktopWindow,
  ): Promise<MessageBoxResult>
}
