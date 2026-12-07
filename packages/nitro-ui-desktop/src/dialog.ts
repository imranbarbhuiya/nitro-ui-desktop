import type { ViewSpec } from 'nitro-ui-renderer'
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

/** Where a dialog attaches as a sheet. Without either, it opens on its own. */
export interface DialogParent {
  /** Attaches the dialog as a sheet to this window. */
  parentWindow?: DesktopWindow
  /** Attaches the dialog as a sheet to the window showing this view, such as the main window. */
  parentView?: ViewSpec
}

export interface OpenDialogParams extends OpenDialogOptions, DialogParent {}

export interface SaveDialogParams extends SaveDialogOptions, DialogParent {}

export interface MessageBoxParams extends MessageBoxOptions, DialogParent {}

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
    return NativeDesktopDialog.showOpenDialog(options, nativeParent, params.parentView)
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
    return NativeDesktopDialog.showSaveDialog(options, nativeParent, params.parentView)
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
    return NativeDesktopDialog.showMessageBox(options, nativeParent, params.parentView)
  },
}
