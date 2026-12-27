import { createDesktopWindow, DesktopDialog, type DesktopWindow } from 'nitro-ui-desktop'
import { View, ViewController, type ViewRef } from 'nitro-ui-renderer'
import { check } from './desktopTests'
import { probeState } from './probeState'

const state = probeState.desktopDialog
let owner: DesktopWindow | undefined
let closingOwner: DesktopWindow | undefined

async function expectError(call: () => Promise<unknown>, message: string): Promise<void> {
  try {
    await call()
  } catch (error) {
    check(String(error).includes(message), `Expected "${message}", got ${String(error)}`)
    return
  }
  throw new Error(`Expected "${message}"`)
}

async function checkLifetime(): Promise<void> {
  const title = 'Nitro invalid dialog'
  const parentWindow = createDesktopWindow({ show: false, title: 'Nitro pending owner' }, () => <View />)
  // Close in the same turn, before the queued presentation can enter a modal loop.
  let pending
  try {
    pending = DesktopDialog.showMessageBox({ title, parentWindow })
  } finally {
    parentWindow.destroy()
  }
  check((await pending).buttonIndex === -1, 'closing a pending dialog owner did not cancel the request')
  await expectError(() => DesktopDialog.showMessageBox({ title, parentWindow }), 'dialog parent window is closed')
  const parentView = new ViewController().view
  await expectError(() => DesktopDialog.showMessageBox({ title, parentView }), 'dialog parent view is not in a window')
  for (const choose of [false, true]) {
    await expectError(() => DesktopDialog.showOpenDialog({ title, canChooseFiles: choose, canChooseDirectories: choose }),
      'requires choosing either files or directories')
  }
}

async function checkOwnerClose(kind: 'message' | 'open'): Promise<void> {
  const parentWindow = createDesktopWindow({ title: 'Nitro closing owner', width: 360, height: 240 }, () => <View />)
  closingOwner = parentWindow
  let closes = 0
  parentWindow.onClose(() => { closes++ })
  state.started++
  if (kind === 'message') {
    // Escape would return the Cancel button's index. Closing the owner must return -1.
    const result = await DesktopDialog.showMessageBox({ title: 'Nitro closing message', buttons: ['Keep', 'Cancel'], parentWindow })
    check(result.buttonIndex === -1, `closing the message owner returned button ${result.buttonIndex}`)
  } else {
    const result = await DesktopDialog.showOpenDialog({ title: 'Nitro closing open', parentWindow })
    check(result.canceled && result.paths.length === 0, 'closing the Open owner returned a selection')
  }
  check(closes === 1 && !parentWindow.isVisible, `${kind} owner still visible or received ${closes} close events`)
  closingOwner = undefined
}

async function checkDialogs(): Promise<void> {
  const parentView = await new Promise<ViewRef>((resolve) => {
    owner = createDesktopWindow({ title: 'Nitro dialog owner', width: 360, height: 240 },
      () => <View ref={(view) => { if (view) resolve(view) }} />)
  })
  // After each owner closes, the same kind of dialog must still work in the surviving window.
  await checkOwnerClose('message')
  state.started++
  const message = await DesktopDialog.showMessageBox({
    title: 'Nitro dialog message', message: 'Choose the second button', buttons: ['Keep', 'Replace', 'Cancel'], parentWindow: owner,
  })
  check(message.buttonIndex === 1, `second button returned ${message.buttonIndex}`)

  const filters = [{ name: 'Text', extensions: ['txt', 'md'] }]
  await checkOwnerClose('open')
  state.started++
  const open = await DesktopDialog.showOpenDialog({ title: 'Nitro dialog open', parentView, allowsMultipleSelection: true, filters })
  check(open.canceled && open.paths.length === 0, 'canceling Open returned a selection')
  state.started++
  const save = await DesktopDialog.showSaveDialog({ title: 'Nitro dialog save', parentWindow: owner, defaultFileName: 'notes.txt', filters })
  check(save.canceled && save.path === undefined, 'canceling Save returned a path')
}

export const desktopDialogActions = {
  desktopDialog(interactive: number) {
    state.started = 0
    state.result = ''
    state.error = ''
    void checkLifetime().then(async () => {
      if (interactive) await checkDialogs()
      state.result = 'passed'
    }).catch((error) => { state.error = String(error) })
  },
  desktopDialogCleanup() {
    closingOwner?.destroy()
    closingOwner = undefined
    owner?.destroy()
    owner = undefined
  },
}
