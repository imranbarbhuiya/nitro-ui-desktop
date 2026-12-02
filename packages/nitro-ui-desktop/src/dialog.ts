import { assertDesktopSupported } from './platform'
import type {
  MessageBoxOptions,
  MessageBoxResult,
  OpenDialogOptions,
  OpenDialogResult,
  SaveDialogOptions,
  SaveDialogResult,
} from './specs/DesktopTypes'
import { NativeDesktopDialog } from './specs/NativeDesktopDialog.nitro'
import type { DesktopWindow } from './window'

export interface OpenDialogParams extends OpenDialogOptions {
  parentWindow?: DesktopWindow
}

export interface SaveDialogParams extends SaveDialogOptions {
  parentWindow?: DesktopWindow
}

export interface MessageBoxParams extends MessageBoxOptions {
  parentWindow?: DesktopWindow
}

export const DesktopDialog = {
  showOpenDialog(params: OpenDialogParams = {}): Promise<OpenDialogResult> {
    assertDesktopSupported('DesktopDialog.showOpenDialog')
    const nativeParent = params.parentWindow?.getNativeWindow()
    const options: OpenDialogOptions = {
      title: params.title,
      message: params.message,
      defaultPath: params.defaultPath,
      canChooseFiles: params.canChooseFiles,
      canChooseDirectories: params.canChooseDirectories,
      allowsMultipleSelection: params.allowsMultipleSelection,
      filters: params.filters,
    }
    return NativeDesktopDialog.showOpenDialog(options, nativeParent)
  },

  showSaveDialog(params: SaveDialogParams = {}): Promise<SaveDialogResult> {
    assertDesktopSupported('DesktopDialog.showSaveDialog')
    const nativeParent = params.parentWindow?.getNativeWindow()
    const options: SaveDialogOptions = {
      title: params.title,
      message: params.message,
      defaultPath: params.defaultPath,
      defaultFileName: params.defaultFileName,
      filters: params.filters,
    }
    return NativeDesktopDialog.showSaveDialog(options, nativeParent)
  },

  showMessageBox(params: MessageBoxParams): Promise<MessageBoxResult> {
    assertDesktopSupported('DesktopDialog.showMessageBox')
    const nativeParent = params.parentWindow?.getNativeWindow()
    const options: MessageBoxOptions = {
      title: params.title,
      message: params.message,
      style: params.style,
      buttons: params.buttons,
    }
    return NativeDesktopDialog.showMessageBox(options, nativeParent)
  },
}
