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

/** A parent makes the dialog a sheet on macOS or an owned modal dialog on Windows. */
export interface DialogParent {
  /** Use this window as the parent. Takes precedence over parentView. */
  parentWindow?: DesktopWindow
  /** Use the window showing this view, such as the main window, as the parent. */
  parentView?: ViewSpec
}

export interface OpenDialogParams extends OpenDialogOptions, DialogParent {}

export interface SaveDialogParams extends SaveDialogOptions, DialogParent {}

export interface MessageBoxParams extends MessageBoxOptions, DialogParent {}

export const DesktopDialog = {
  showOpenDialog(params: OpenDialogParams = {}): Promise<OpenDialogResult> {
    assertDesktopSupported('DesktopDialog.showOpenDialog')
    const { parentWindow, parentView, ...options } = params
    return NativeDesktopDialog.showOpenDialog(options, parentWindow?.getNativeWindow(), parentView)
  },

  showSaveDialog(params: SaveDialogParams = {}): Promise<SaveDialogResult> {
    assertDesktopSupported('DesktopDialog.showSaveDialog')
    const { parentWindow, parentView, ...options } = params
    return NativeDesktopDialog.showSaveDialog(options, parentWindow?.getNativeWindow(), parentView)
  },

  showMessageBox(params: MessageBoxParams): Promise<MessageBoxResult> {
    assertDesktopSupported('DesktopDialog.showMessageBox')
    const { parentWindow, parentView, ...options } = params
    return NativeDesktopDialog.showMessageBox(options, parentWindow?.getNativeWindow(), parentView)
  },
}
