import { useEffect, useRef, useState } from 'react'
import { addWindowDragRegion, createDesktopWindow, DesktopApp, DesktopWindowManager, type DesktopWindow, type WindowFrame } from 'nitro-ui-desktop'
import { View, type ViewRef } from 'nitro-ui-renderer'
import { check, mustThrow } from './desktopTests'
import { probeState } from './probeState'

const state = probeState.desktopWindow
let first: DesktopWindow
let sibling: DesktopWindow
let updateSibling: (() => void) | undefined
let dragError = ''

function Child({ win, second = false }: { win: DesktopWindow; second?: boolean }) {
  const ref = useRef<ViewRef>(null)
  const [updated, setUpdated] = useState(false)
  useEffect(() => {
    state.mounts++
    if (second) updateSibling = () => setUpdated(true)
    try {
      const view = ref.current
      if (!view) throw new Error('missing drag region view')
      const drag = second ? addWindowDragRegion(view) : win.addDragRegion(view)
      drag.remove()
      drag.remove()
    } catch (error) {
      dragError = String(error)
    }
    return () => {
      if (second) updateSibling = undefined
      state.unmounts++
    }
  }, [win, second])
  useEffect(() => {
    if (updated) state.updated = true
  }, [updated])
  return <View ref={ref} layout={{ width: updated ? 120 : 100, height: 40 }} />
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1
}

function checkFrame(win: DesktopWindow, expected: WindowFrame): void {
  const frame = win.getFrame()
  check(near(frame.x, expected.x) && near(frame.y, expected.y) && near(frame.width, expected.width) && near(frame.height, expected.height),
    `expected frame ${JSON.stringify(expected)}, got ${JSON.stringify(frame)}`)
}

function checkGeometry(win: DesktopWindow): void {
  const created = win.getFrame()
  checkFrame(win, { x: 40, y: created.y, width: 360, height: 240 })
  win.setMinSize(320, 180)
  win.setMaxSize(400, 280)
  win.setSize(300, 320)
  checkFrame(win, { ...created, width: 320, height: 280 })
  win.setMaxSize(Infinity, Infinity)
  win.setPosition(64, 80)
  win.setSize(440, 300)
  checkFrame(win, { x: 64, y: 80, width: 440, height: 300 })
  mustThrow(() => win.setFrame({ ...created, x: Infinity }), 'Window frame must')
  mustThrow(() => win.setPosition(NaN, 0), 'Window position must')
  mustThrow(() => win.setSize(0, 180), 'Window size must')
  mustThrow(() => win.setMinSize(-1, 100), 'Window minSize must')
  mustThrow(() => win.setMaxSize(0, 100), 'Window maxSize must')
  const target = { x: 100, y: 120, width: 420, height: 260 }
  win.onMove(({ x, y }) => { if (near(x, target.x) && near(y, target.y)) state.moved = true })
  win.onResize(({ width, height }) => { if (near(width, target.width) && near(height, target.height)) state.resized = true })
  win.setFrame(target)
  checkFrame(win, target)
  state.frame = win.getFrame()
}

function veto(): boolean {
  state.vetoes++
  return false
}

function vetoQuit(): boolean {
  state.quitRequests++
  return false
}

function checkEmpty(): void {
  check(DesktopWindowManager.getOpenWindowCount() === 0, 'open desktop window')
  check(DesktopWindowManager.getLiveNativeWindowCount() === 0, 'live native desktop window')
  check(DesktopWindowManager.getLastWindowClosePolicy() === 'quit', 'expected the default Windows quit policy')
}

export const desktopWindowActions = {
  desktopWindowAutosave() {
    const options = { show: false, frameAutosaveName: `nitro-window-test-${Date.now()}`, width: 300, height: 180 }
    const original = createDesktopWindow(options, () => <View />)
    const target = { x: 48, y: 56, width: 350, height: 240 }
    try {
      original.setFrame(target)
    } finally {
      original.destroy()
    }
    const reopened = createDesktopWindow(options, () => <View />)
    try {
      checkFrame(reopened, target)
    } finally {
      reopened.destroy()
    }
  },
  desktopWindowOpen() {
    checkEmpty()
    mustThrow(() => createDesktopWindow({ show: false, vibrancy: 'sidebar' }, () => <View />), 'only on macOS')
    mustThrow(() => createDesktopWindow({ show: false }, () => { throw new Error('render failed') }), 'render failed')
    check(DesktopWindowManager.getOpenWindowCount() === 0, 'render failure left a window open')
    first = createDesktopWindow({ show: false, title: 'Before rename', x: 40, width: 360, height: 240 }, (win) => <Child win={win} />)
    sibling = createDesktopWindow({ show: false, title: 'Nitro test sibling', width: 360, height: 240 }, (win) => <Child win={win} second />)
    check(first.id !== sibling.id && first.id !== '' && sibling.id !== '', 'missing or duplicated window ID')
    check(DesktopWindowManager.getOpenWindowCount() === 2 && DesktopWindowManager.getLiveNativeWindowCount() === 2, 'expected two desktop windows')
    check(near(first.getFrame().y, sibling.getFrame().y), 'setting just x lost vertical centering')
    const siblingFrame = sibling.getFrame()
    checkGeometry(first)
    checkFrame(sibling, siblingFrame)
    first.title = 'Nitro test child'
    sibling.resizable = false
    sibling.closable = false
    sibling.minimizable = false
    sibling.alwaysOnTop = true
    check(!sibling.resizable && !sibling.closable && !sibling.minimizable && sibling.alwaysOnTop, 'window flags did not change')
    sibling.resizable = true
    sibling.closable = true
    sibling.minimizable = true
    sibling.alwaysOnTop = false
    sibling.titleBarStyle = 'hidden'
    check(sibling.titleBarStyle === 'hidden', 'title bar did not hide')
    sibling.titleBarStyle = 'hiddenInset'
    check(sibling.titleBarStyle === 'hiddenInset', 'caption buttons did not return')
    mustThrow(() => { sibling.titleBarStyle = 'transparent' }, 'only on macOS')
    sibling.titleBarStyle = 'default'
    check(first.title === 'Nitro test child' && sibling.titleBarStyle === 'default' && sibling.vibrancy === 'none', 'title or chrome mismatch')
    check(!first.isVisible && !first.isMinimized && !first.isFocused && !first.isFullscreen && !sibling.isVisible, 'unexpected initial visibility')
    first.onClose(() => {
      const frame = first.getFrame()
      state.closed += first.title === 'Nitro test child' && near(frame.width, 420) && near(frame.height, 260) ? 'a' : 'lost frame or title'
    })
    const removed = first.onClose(() => { state.closed += 'removed' })
    removed.remove()
    removed.remove()
    first.onClose(() => {
      state.closed += 'b'
      first.getNativeWindow().destroy()
    })
    first.onClose(() => {
      state.closed += 'c'
      updateSibling?.()
    })
    sibling.onClose(() => { state.closed += 'd' })
    first.setShouldCloseHandler(veto)
    first.close()
    check(state.vetoes === 1 && state.closed === '', 'JS close was not vetoed')
  },
  desktopWindowAllow() {
    check(!dragError, dragError)
    check(state.vetoes === 2 && state.closed === '' && !state.unmounts, 'WM_CLOSE was not vetoed')
    first.setShouldCloseHandler(undefined)
  },
  desktopWindowShow() {
    sibling.titleBarStyle = 'hiddenInset'
    sibling.vibrancy = 'window'
    sibling.show()
    check(sibling.isVisible && sibling.vibrancy === 'window', 'show or window backdrop')
    const frame = sibling.getFrame()
    sibling.minimize()
    check(sibling.isMinimized, 'sibling did not minimize')
    sibling.setSize(410, 285)
    sibling.show()
    check(!sibling.isMinimized, 'show did not restore a minimized window')
    checkFrame(sibling, { ...frame, width: 410, height: 285 })
    sibling.hide()
    check(!sibling.isVisible, 'hide left the sibling visible')
    sibling.vibrancy = 'none'
    sibling.titleBarStyle = 'default'
    let events = ''
    sibling.onFullscreenChange((full) => { events += full ? 'enter' : 'exit' })
    sibling.setFullscreen(true)
    check(sibling.isFullscreen, 'did not enter fullscreen')
    sibling.setSize(420, 300)
    sibling.setFullscreen(false)
    check(!sibling.isFullscreen && events === 'enterexit', 'fullscreen state or listener order')
    checkFrame(sibling, { ...sibling.getFrame(), width: 420, height: 300 })
    sibling.hide()
    DesktopApp.setShouldQuitHandler(vetoQuit)
  },
  desktopWindowKeepRunning() {
    DesktopWindowManager.setLastWindowClosePolicy('keepRunning')
  },
  desktopWindowShowBoth() {
    DesktopApp.show()
    DesktopWindowManager.setLastWindowClosePolicy('quit')
    state.quitRequests = 0
    sibling.show()
    check(sibling.isVisible, 'missing visible sibling')
  },
  desktopWindowMinimize() {
    sibling.minimize()
    check(sibling.isMinimized && sibling.isVisible, 'minimized sibling disappeared')
  },
  desktopWindowDestroy() {
    check(state.closed === 'abc' && state.unmounts === 1 && state.updated, 'close order, unmount or sibling update')
    check(DesktopWindowManager.getOpenWindowCount() === 1, 'expected only the sibling')
    first.close()
    first.destroy()
    checkFrame(first, { x: 0, y: 0, width: 0, height: 0 })
    sibling.setShouldCloseHandler(veto)
    sibling.destroy()
  },
  desktopWindowFinished() {
    DesktopApp.setShouldQuitHandler(undefined)
    DesktopApp.show()
    check(state.closed === 'abcd' && state.vetoes === 2, 'destroy invoked the veto or repeated close listeners')
    check(state.quitRequests === 1, 'expected one quit request after closing the last window')
    checkEmpty()
  },
  desktopWindowCloseWithHiddenMain() {
    state.quitRequests = 0
    DesktopApp.setShouldQuitHandler(vetoQuit)
    sibling = createDesktopWindow({ show: false }, () => <View />)
    first = createDesktopWindow({}, () => <View />)
    DesktopApp.hide()
    check(!sibling.isVisible && first.isVisible && state.quitRequests === 0, 'hiding the main window requested a quit')
    first.setShouldCloseHandler(() => {
      first.hide()
      return true
    })
    first.close()
    check(DesktopWindowManager.getOpenWindowCount() === 1, 'expected only the hidden palette')
  },
  desktopWindowCleanup() {
    DesktopApp.show()
    DesktopWindowManager.setLastWindowClosePolicy('quit')
    DesktopApp.setShouldQuitHandler(undefined)
    first?.destroy()
    sibling?.destroy()
  },
  desktopWindowBeforeReload() {
    DesktopWindowManager.setLastWindowClosePolicy('keepRunning')
    createDesktopWindow({ show: false, title: 'Nitro test reload' }, () => <View />)
    check(DesktopWindowManager.getOpenWindowCount() === 1 && DesktopWindowManager.getLastWindowClosePolicy() === 'keepRunning',
      'missing window or keepRunning policy before reload')
  },
  desktopWindowAfterReload: checkEmpty,
}
