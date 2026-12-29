import { DesktopApp, DesktopClipboard, DesktopNotifications, DesktopShell, DesktopShortcuts, type DesktopSubscription, getDesktopClipboard } from 'nitro-ui-desktop'
import { ImageFactory } from 'nitro-ui-renderer/hybrids'
import { probeState } from './probeState'

export function check(condition: boolean, detail: string): void {
  if (!condition) throw new Error(detail)
}

export function mustThrow(call: () => unknown, message: string): void {
  try {
    call()
  } catch (error) {
    check(String(error).includes(message), `Expected "${message}", got ${String(error)}`)
    return
  }
  throw new Error(`Expected "${message}"`)
}

export async function expectError(call: () => Promise<unknown>, message: string): Promise<void> {
  try {
    await call()
  } catch (error) {
    check(String(error).includes(message), `Expected "${message}", got ${String(error)}`)
    return
  }
  throw new Error(`Expected "${message}"`)
}

function checkApp(): void {
  check(DesktopApp.getLocale().length > 0 && DesktopApp.getPreferredLanguages().length > 0, 'empty locale or languages')
  for (const name of ['home', 'desktop', 'documents', 'downloads', 'temp', 'appData', 'cache', 'logs'] as const) {
    check(DesktopApp.getPath(name).length > 0, `missing ${name} path`)
  }
  const screens = DesktopApp.getScreens()
  check(screens.filter((screen) => screen.isPrimary).length === 1, 'expected one primary monitor')
  for (const { id, frame, visibleFrame, scaleFactor } of screens) {
    check(id.length > 0 && frame.width > 0 && frame.height > 0 && scaleFactor > 0, 'invalid monitor geometry')
    check(visibleFrame.width > 0 && visibleFrame.height > 0, 'empty work area')
  }
  const accent = DesktopApp.getAccentColor()
  check(Number.isInteger(accent) && accent >= 0 && accent <= 0xffffffff, 'invalid accent color')
  check(typeof DesktopApp.isReducedMotionEnabled() === 'boolean', 'missing motion preference')
  check(['enabled', 'disabled', 'requiresApproval', 'notFound', 'unsupported'].includes(DesktopApp.getLaunchAtLoginStatus()), 'invalid login status')
  mustThrow(() => DesktopApp.getActivationPolicy(), 'only supported on macOS')
  mustThrow(() => DesktopApp.setActivationPolicy('regular'), 'only supported on macOS')
  for (const subscribe of [DesktopApp.onScreensChanged, DesktopApp.onPowerEvent, DesktopApp.onSecondInstance, DesktopApp.onOpenFiles, DesktopApp.onOpenUrl]) {
    const subscription = subscribe(() => {})
    subscription.remove()
    subscription.remove()
  }
  DesktopApp.setShouldQuitHandler(() => false)
  DesktopApp.setShouldQuitHandler(undefined)
  const lock = `nitro-example-${Date.now()}`
  for (let attempt = 0; attempt < 2; attempt++) {
    check(DesktopApp.requestSingleInstanceLock(lock), 'failed to acquire instance lock')
    try {
      mustThrow(() => DesktopApp.requestSingleInstanceLock(''), 'must be non-empty')
    } finally {
      DesktopApp.releaseSingleInstanceLock()
    }
  }
  try {
    DesktopApp.setDockBadge('7')
    check(DesktopApp.getDockBadge() === '7', 'missing badge')
  } finally {
    DesktopApp.setDockBadge('')
  }
  check(DesktopApp.getDockBadge() === '', 'badge did not clear')
  DesktopApp.cancelBounceDock(DesktopApp.bounceDock())
}

export function checkShortcuts(): void {
  const key = 'CmdOrCtrl+Shift+Alt+F19'
  const equivalent = ' Alt + Control + Shift + f19 '
  const register = () => DesktopShortcuts.register(key, () => {
    probeState.desktop.triggers++
    DesktopShortcuts.unregister(probeState.desktop.id)
  })
  mustThrow(() => DesktopShortcuts.register('Ctrl+Plus', () => {}), 'no fixed key')
  mustThrow(() => DesktopShortcuts.register('Ctrl+F12', () => {}), 'reserves F12')
  mustThrow(() => DesktopShortcuts.register('Ctrl+Shift', () => {}), 'needs a key')
  const old = register()
  DesktopShortcuts.unregisterAll()
  check(!DesktopShortcuts.isRegistered(key), 'unregisterAll retained a shortcut')
  probeState.desktop.id = register()
  DesktopShortcuts.unregister(old)
  check(DesktopShortcuts.isRegistered(equivalent), 'registration lost or alias mismatch')
  mustThrow(() => DesktopShortcuts.register(equivalent, () => {}), 'already registered')
}

export function checkDesktop(): void {
  checkApp()
  mustThrow(() => new DesktopClipboard('private'), 'no named pasteboards')
  mustThrow(() => getDesktopClipboard().release(), 'cannot release')
  checkShortcuts()
}

// The SDK stores unpackaged notification registration in the user profile. Only run on disposable runners.
export async function checkNotifications(): Promise<void> {
  const subscription = DesktopNotifications.onClick(() => {})
  subscription.remove()
  subscription.remove()
  const status = await DesktopNotifications.getPermissionStatus()
  check(['authorized', 'denied', 'unavailable'].includes(status), 'unexpected Windows permission status')
  check(await DesktopNotifications.requestPermission() === status, 'requestPermission changed Windows settings')
  const actions = Array.from({ length: 6 }, (_, index) => ({ id: String(index), title: 'Invalid' }))
  try {
    await DesktopNotifications.show({ title: 'Too many actions', actions })
  } catch (error) {
    const reason = status === 'authorized' ? 'five actions' : status === 'denied' ? 'disabled' : 'unavailable'
    check(String(error).includes(reason), String(error))
    return
  }
  throw new Error('show accepted six actions')
}

const listeners: DesktopSubscription[] = []

export function listenForSecondInstance(pid = 0): void {
  if (!pid) {
    for (const listener of listeners.splice(0)) listener.remove()
    DesktopApp.releaseSingleInstanceLock()
    return
  }
  check(DesktopApp.requestSingleInstanceLock(`nitro-self-test-${pid}`), 'another instance owns the test lock')
  listeners.push(
    DesktopApp.onSecondInstance((args) => { probeState.desktop.second += args.slice(1).join('|') }),
    DesktopApp.onOpenFiles((paths) => { probeState.desktop.files += paths.join('|') }),
    DesktopApp.onOpenUrl((url) => { probeState.desktop.urls += url }),
  )
}

// Explicitly enabled on disposable runners. A normal self-test never reads or writes clipboard data.
export function checkClipboard(): void {
  const clipboard = getDesktopClipboard()
  const text = 'Hello 🌍 — 東京'
  const before = clipboard.changeCount
  try {
    clipboard.setText(text)
    check(clipboard.getText() === text && clipboard.changeCount !== before, 'Unicode clipboard text or sequence number')
    const html = `<b>${text}</b>`
    clipboard.setHtml(html, text)
    check(clipboard.getHtml() === html && clipboard.getText() === text, 'HTML fragment offsets or fallback')
    const files = ['C:\\one.txt', 'C:\\two 東京.txt'] as const
    clipboard.setFiles(['C:/one.txt', files[1]])
    check(JSON.stringify(clipboard.getFiles()) === JSON.stringify(files) && clipboard.getHtml() === undefined, 'file list or stale HTML')
    clipboard.setImage(ImageFactory.createBlankImage(3, 2, true, { r: 0, g: 0, b: 1, a: 1 }))
    const image = clipboard.getImage()
    check(image?.width === 3 && image.height === 2, 'clipboard image dimensions')
  } finally {
    clipboard.clear()
  }
  check(clipboard.getImage() === undefined && clipboard.getFiles().length === 0 && clipboard.getText() === undefined, 'clear retained clipboard data')
}

export async function checkShell(): Promise<void> {
  const missing = `C:\\nitro-self-test-missing-${Date.now()}\\missing.txt`
  mustThrow(() => DesktopShell.revealInFileManager(missing), 'does not exist')
  mustThrow(() => DesktopShell.revealInFileManager('C:\\NUL'), 'device')
  await expectError(() => DesktopShell.openUrl('file:///C:/nitro-selftest-missing.exe'), 'DesktopShell.openPath')
  await expectError(() => DesktopShell.openUrl('nitro-selftest-missing.exe'), 'has no scheme')
  await expectError(() => DesktopShell.openPath(missing), 'does not exist')
  await expectError(() => DesktopShell.moveToTrash(missing), 'does not exist')
  await expectError(() => DesktopShell.moveToTrash('relative.txt'), 'absolute local path')
}
