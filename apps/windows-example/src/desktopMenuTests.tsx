import { createDesktopWindow, DesktopApp, DesktopMenu, type DesktopWindow } from 'nitro-ui-desktop'
import { View } from 'nitro-ui-renderer'
import { check, mustThrow } from './desktopTests'
import { probeState } from './probeState'

const state = probeState.desktopMenu
let child: DesktopWindow | undefined

function clicked(id: string): void {
  state.clicks++
  state.last = id
}

export const desktopMenuActions = {
  desktopMenuOpen() {
    state.clicks = 0
    state.quits = 0
    state.refreshes = 0
    state.selects = 0
    state.last = ''
    DesktopApp.setShouldQuitHandler(() => {
      state.quits++
      return false
    })
    DesktopMenu.setApplicationMenu([{
      label: 'File',
      submenu: [
        { id: 'save', label: 'Save', shortcut: 'CmdOrCtrl+S', onClick: () => clicked('save') },
        // The parent's auto-generated ID must not collide with this explicit one.
        { id: 'menu-item-1', label: 'Export', enabled: false, submenu: [{ label: 'PDF', shortcut: 'Ctrl+E', onClick: () => clicked('pdf') }] },
        { id: 'divider', type: 'separator' },
        { role: 'quit', onClick: () => clicked('quit') },
        { label: 'Refresh', shortcut: 'F5', onClick: () => { state.refreshes++ } },
      ],
    }, {
      label: 'Canvas',
      submenu: [{ label: 'Select shapes', shortcut: 'Ctrl+A', onClick: () => { state.selects++ } }],
    }])
    // The second window must pick up an already installed menu.
    child = createDesktopWindow({ title: 'Nitro menu test', width: 380, height: 240 }, () => <View />)
  },
  desktopMenuPatch() {
    mustThrow(() => DesktopMenu.setApplicationMenu([{ label: 'Bad key', shortcut: 'Ctrl+UnknownKey' }]), 'Unknown key')
    mustThrow(() => DesktopMenu.setApplicationMenu([{ role: 'hideOthers' }]), 'only on macOS')
    check(!DesktopMenu.updateMenuItem('missing', { enabled: true }), 'updated an unknown item')
    check(!DesktopMenu.updateMenuItem('divider', { label: 'Separator' }), 'updated a separator')
    check(DesktopMenu.updateMenuItem('save', { label: 'Save As', enabled: false, checked: true }), 'lost the previous menu')
  },
  desktopMenuEnable() {
    check(DesktopMenu.updateMenuItem('save', { enabled: true, checked: false }), 'failed to enable Save As')
  },
  desktopMenuReplace() {
    DesktopMenu.setApplicationMenu([
      { label: 'File', submenu: [{ role: 'quit', shortcut: '' }] },
      { label: 'Help', onClick: () => clicked('help') },
    ], { mergeDefaultEditMenu: false })
    check(!DesktopMenu.updateMenuItem('save', { enabled: true }), 'updated a replaced item')
  },
  desktopMenuReset() {
    DesktopMenu.resetApplicationMenu()
    DesktopMenu.resetApplicationMenu()
  },
  desktopMenuCleanup() {
    DesktopApp.setShouldQuitHandler(undefined)
    child?.destroy()
    child = undefined
    DesktopMenu.resetApplicationMenu()
  },
}
