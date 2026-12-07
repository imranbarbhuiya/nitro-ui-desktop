import { iOS, type HybridObject } from 'nitro-core'
import type {
  MessageBoxOptions,
  MessageBoxResult,
  OpenDialogOptions,
  OpenDialogResult,
  SaveDialogOptions,
  SaveDialogResult,
} from './DesktopTypes'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { NativeDesktopWindow } from './NativeDesktopWindow.nitro'

export * from '#nitro/NativeDesktopDialog'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopDialog' } })
export declare class NativeDesktopDialog extends HybridObject {
  static showOpenDialog(
    options: OpenDialogOptions,
    parentWindow?: NativeDesktopWindow,
    parentView?: View,
  ): Promise<OpenDialogResult>

  static showSaveDialog(
    options: SaveDialogOptions,
    parentWindow?: NativeDesktopWindow,
    parentView?: View,
  ): Promise<SaveDialogResult>

  static showMessageBox(
    options: MessageBoxOptions,
    parentWindow?: NativeDesktopWindow,
    parentView?: View,
  ): Promise<MessageBoxResult>
}
