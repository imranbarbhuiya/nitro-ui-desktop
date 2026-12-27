import { DesktopMenu, DesktopTray, type MenuItem } from 'nitro-ui-desktop'
import { ImageFactory } from 'nitro-ui-renderer/hybrids'
import { check, mustThrow } from './desktopTests'
import { probeState } from './probeState'

const state = probeState.desktopPopup
let tray: DesktopTray | undefined

function items(label: string): MenuItem[] {
  return [
    { label, checked: true, enabled: false, shortcut: 'CmdOrCtrl+S' },
    { type: 'separator' },
    { label: 'Group', submenu: [{ label: 'Nested', onClick: () => { state.commands++ } }] },
  ]
}

export const desktopPopupActions = {
  desktopPopup() {
    mustThrow(() => DesktopMenu.setApplicationMenu([{ id: 'a' }, { id: 'a' }]), 'unique')
    mustThrow(() => DesktopMenu.showContextMenu([{ label: 'Bad' }], { x: NaN, y: 20 }), 'out of range')
    mustThrow(() => DesktopMenu.showContextMenu([{ shortcut: 'Ctrl+Shift' }], { x: 1, y: 1 }), 'needs a key')
    DesktopMenu.showContextMenu(items('A & B'), { x: 100, y: 100 })
  },
  desktopTray(explorer: number) {
    mustThrow(() => new DesktopTray({ title: 'Text' }), 'only on macOS')
    mustThrow(() => new DesktopTray({ symbolName: 'timer' }), 'only on macOS')
    mustThrow(() => new DesktopTray({ tooltip: 'x'.repeat(128) }), '127')
    if (!explorer) {
      mustThrow(() => new DesktopTray(), 'notification area')
      return
    }
    state.buttons = ''
    const icon = new DesktopTray({ tooltip: 'Sync' })
    tray = icon
    check(icon.title === '' && icon.tooltip === 'Sync' && !icon.isRemoved, 'initial tray state')
    icon.tooltip = 'Up to date 🌍'
    check(icon.tooltip === 'Up to date 🌍', 'Unicode tooltip')
    mustThrow(() => { icon.title = 'Text' }, 'only on macOS')
    mustThrow(() => { icon.tooltip = 'a\0b' }, 'NUL')
    mustThrow(() => icon.setIconFromFile(''), 'it is empty')
    icon.setIconFromImage(ImageFactory.createBlankImage(7, 3, true, { r: 0, g: 0, b: 1, a: 1 }))
    icon.setMenu(items('Before'))
    icon.setOnClick((button) => {
      state.buttons += button
      if (button === 'left') icon.setMenu(items('Updated'))
      else icon.remove()
    })
  },
  desktopTrayFinish() {
    check(tray?.isRemoved === true && state.buttons === 'leftright', 'expected removal on right click')
    check(state.commands === 0, 'dismissal invoked a menu command')
    tray?.remove()
    tray = undefined
  },
  desktopTrayCleanup() {
    tray?.remove()
    tray = undefined
  },
  desktopMenuBeforeReload(explorer: number) {
    DesktopMenu.setApplicationMenu([{ id: 'old', label: 'Old', shortcut: 'Ctrl+F19' }])
    if (explorer) new DesktopTray({ tooltip: 'Reload test' })
  },
  desktopMenuAfterReload() {
    check(!DesktopMenu.updateMenuItem('old', { enabled: true }), 'menu registration survived reload')
  },
}
