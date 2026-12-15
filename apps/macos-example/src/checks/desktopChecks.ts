import { createElement, useEffect } from 'react'
import {
  createDesktopWindow,
  DesktopApp,
  DesktopClipboard,
  DesktopDialog,
  DesktopMenu,
  DesktopNotifications,
  DesktopShell,
  DesktopShortcuts,
  DesktopTray,
  DesktopWindowManager,
  type DesktopSubscription,
  type DesktopWindow,
  type SystemPathName,
} from 'nitro-ui-desktop'
import { Text, View } from 'nitro-ui-renderer'
import type { ImageLoader } from 'nitro-ui-renderer/hybrids'
import { resetPersistedMenusScreenStateForTest } from '../screens/DesktopMenusTrayScreen'
import { installDesktopApiFixBridge } from './desktopApiFixChecks'
import type { CheckOutcome } from './partAChecks'

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/**
 * Polls every 10 ms until `condition` holds, for about two seconds. Use it for anything that follows a call some
 * time later, such as React mounting or unmounting a window's content.
 */
async function waitUntil(condition: () => boolean): Promise<boolean> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) {
      return true
    }
    await delay(10)
  }
  return condition()
}

function ChildProbe({
  label,
  onMount,
  onUnmount,
}: {
  label: string
  onMount: () => void
  onUnmount: () => void
}) {
  useEffect(() => {
    onMount()
    return () => {
      onUnmount()
    }
  }, [onMount, onUnmount])

  return createElement(
    View,
    { layout: { flex: 1, padding: 12 } },
    createElement(Text, { fontSize: 13 }, label),
  )
}

export interface DesktopTestBridge {
  runCoreChecks: () => void
  getCoreChecksJson: () => string
  open20Windows: () => string
  close20Windows: () => string
  get20WindowCounts: () => string
  installTestMenus: () => string
  updateTestMenuItem: () => string
  getMenuCounts: () => string
  showTestContextMenu: () => string
  cleanupTestMenus: () => string
  tryUpdateMenuItem: (id: string) => string
  createTestTray: () => string
  clearTestTrayMenu: () => string
  createDynamicTestTray: () => string
  getTrayState: () => string
  removeTestTray: () => string
  getDockBadge: () => string
  setupNotificationClickProbe: () => string
  getNotificationClickEvents: () => string
  cleanupNotificationClickProbe: () => string
  openDialogHostWindow: () => string
  startSheetOpenDialog: () => string
  startSheetSaveDialog: () => string
  startSheetMessageBox: () => string
  getDialogResult: (kind: string) => string
  closeDialogHostWindow: () => string
  registerTestShortcut: () => string
  getShortcutHits: () => string
  unregisterTestShortcut: () => string
  setupAppEventListeners: () => string
  getAppEvents: () => string
  resetAppEventListeners: () => string
  startShellTrashAndRecent: (tempFilePath: string) => string
  getShellTrashResult: () => string
  openQuitTestWindows: (count: number) => string
  setLastWindowClosePolicyForTest: (policy: 'quit' | 'keepRunning') => string
}

declare global {
  var __nitroDesktopBridge: DesktopTestBridge | undefined
}

export function installDesktopTestBridge(sampleImageLoader: ImageLoader): void {
  installDesktopApiFixBridge()
  let coreChecksJson = ''
  let batchWindows: DesktopWindow[] = []
  let batchMounts = 0
  let batchUnmounts = 0

  let menuPingHits = 0
  let dockMenuHits = 0
  let contextMenuHits = 0

  let activeTray: DesktopTray | undefined
  let trayClickCount = 0
  let trayClickButtons: string[] = []
  let trayMenuItemHits = 0
  let notifClickSub: DesktopSubscription | undefined
  let notifClickEvents: Array<{ id: string; actionId: string }> = []

  let dialogHostWindow: DesktopWindow | undefined
  const dialogResults: Record<string, string> = {}

  let testShortcutId: string | undefined
  let testShortcutHits = 0

  let appSubs: DesktopSubscription[] = []
  let receivedOpenFiles: string[] = []
  let receivedOpenUrls: string[] = []
  let receivedPowerEvents: string[] = []
  let shellTrashResult = ''

  const runCoreChecksAsync = async (): Promise<CheckOutcome[]> => {
    const outcomes: CheckOutcome[] = []

    // 1. DesktopWindow lifecycle, props, titleBarStyle, vibrancy, drag region, close intercept, autosave, events.
    try {
      let childMounted = 0
      let childUnmounted = 0
      let moved = false
      let resized = false
      let closedCount = 0
      const autosaveName = 'NitroSelfTestWindowAutosave'

      const win = createDesktopWindow(
        {
          title: 'SelfTest Child',
          width: 340,
          height: 220,
          minWidth: 240,
          minHeight: 160,
          maxWidth: 800,
          maxHeight: 600,
          resizable: true,
          closable: true,
          minimizable: true,
          alwaysOnTop: false,
          titleBarStyle: 'default',
          vibrancy: 'none',
          frameAutosaveName: autosaveName,
          show: true,
        },
        () =>
          createElement(ChildProbe, {
            label: 'Child Root Active',
            onMount: () => {
              childMounted += 1
            },
            onUnmount: () => {
              childUnmounted += 1
            },
          }),
      )

      const subMove = win.onMove(() => {
        moved = true
      })
      const subResize = win.onResize(() => {
        resized = true
      })
      const subClose = win.onClose(() => {
        closedCount += 1
      })

      // React mounts the content some time after the window opens.
      await waitUntil(() => childMounted === 1)
      win.title = 'SelfTest Updated'
      const titleOk = win.title === 'SelfTest Updated'

      win.setMinSize(260, 180)
      win.setMaxSize(900, 700)
      const frame0 = win.getFrame()
      win.setSize(410, 260)
      win.setPosition(frame0.x + 35, frame0.y + 25)
      await waitUntil(() => moved && resized)
      const frame1 = win.getFrame()
      const sizeOk = Math.abs(frame1.width - 410) <= 2 && Math.abs(frame1.height - 260) <= 2

      win.alwaysOnTop = true
      const alwaysOnTopOk = win.alwaysOnTop === true
      win.resizable = false
      const resizableOk = win.resizable === false
      win.minimizable = false
      const minimizableOk = win.minimizable === false
      win.closable = false
      const closableOk = win.closable === false
      win.closable = true

      win.titleBarStyle = 'hiddenInset'
      const titleBarHiddenInsetOk = win.titleBarStyle === 'hiddenInset'
      win.titleBarStyle = 'transparent'
      const titleBarTransparentOk = win.titleBarStyle === 'transparent'
      win.titleBarStyle = 'hidden'
      const titleBarHiddenOk = win.titleBarStyle === 'hidden'
      win.titleBarStyle = 'default'
      win.setSize(410, 260)
      await delay(30)
      const frameBeforeClose = win.getFrame()

      win.vibrancy = 'sidebar'
      const vibrancySidebarOk = win.vibrancy === 'sidebar'
      win.vibrancy = 'hud'
      const vibrancyHudOk = win.vibrancy === 'hud'
      win.vibrancy = 'none'
      const vibrancyNoneOk = win.vibrancy === 'none'

      win.hide()
      const hiddenOk = win.isVisible === false
      win.show()
      const shownOk = win.isVisible === true

      // Close interception: returning false blocks close.
      let blockClose = true
      win.setShouldCloseHandler(() => !blockClose)
      win.close()
      await delay(40)
      const blockedCloseOk = closedCount === 0 && childUnmounted === 0

      // Allowing close fires onClose, then React unmounts the root over its next few tasks.
      blockClose = false
      win.close()
      await waitUntil(() => closedCount === 1 && childUnmounted === 1)
      // The counts as the check read them, for the detail: they can still change before the report is built.
      const atClose = { closed: closedCount, mounted: childMounted, unmounted: childUnmounted }
      const closedOk = atClose.closed === 1 && atClose.mounted === 1 && atClose.unmounted === 1

      subMove.remove()
      subResize.remove()
      subClose.remove()

      // Remembered frame via frameAutosaveName.
      const win2 = createDesktopWindow(
        {
          title: 'Autosave Restored',
          width: 300,
          height: 200,
          frameAutosaveName: autosaveName,
          show: true,
        },
        () =>
          createElement(ChildProbe, {
            label: 'Restored',
            onMount: () => {},
            onUnmount: () => {},
          }),
      )
      const restoredFrame = () => {
        const frame = win2.getFrame()
        return (
          Math.abs(frame.width - frameBeforeClose.width) <= 4 &&
          Math.abs(frame.height - frameBeforeClose.height) <= 4
        )
      }
      const autosaveRestoredOk = await waitUntil(restoredFrame)
      const frame2 = win2.getFrame()
      win2.destroy()
      await delay(40)

      const passed =
        titleOk &&
        sizeOk &&
        moved &&
        resized &&
        alwaysOnTopOk &&
        resizableOk &&
        minimizableOk &&
        closableOk &&
        titleBarHiddenInsetOk &&
        titleBarTransparentOk &&
        titleBarHiddenOk &&
        vibrancySidebarOk &&
        vibrancyHudOk &&
        vibrancyNoneOk &&
        hiddenOk &&
        shownOk &&
        blockedCloseOk &&
        closedOk &&
        autosaveRestoredOk

      outcomes.push({
        name: 'desktop.window.lifecycleAndProps',
        passed: passed,
        detail: `title=${titleOk} size=${sizeOk} moved=${moved} resized=${resized} onTop=${alwaysOnTopOk} styleFlags=${resizableOk && minimizableOk && closableOk} titleBar=${titleBarHiddenInsetOk && titleBarTransparentOk && titleBarHiddenOk} vib=${vibrancySidebarOk && vibrancyHudOk && vibrancyNoneOk} vis=${hiddenOk && shownOk} blockClose=${blockedCloseOk} closed=${closedOk}(events=${atClose.closed},m=${atClose.mounted},u=${atClose.unmounted}) autosave=${autosaveRestoredOk}(${Math.round(frameBeforeClose.width)}x${Math.round(frameBeforeClose.height)}->${Math.round(frame2.width)}x${Math.round(frame2.height)})`,
      })
    } catch (error) {
      outcomes.push({
        name: 'desktop.window.lifecycleAndProps',
        passed: false,
        detail: String(error),
      })
    }

    // A window closed before React mounted its content never shows that content: what mounts is unmounted again.
    try {
      let earlyMounted = 0
      let earlyUnmounted = 0
      let laterMounted = 0
      const early = createDesktopWindow(
        { title: 'SelfTest Closed Early', width: 240, height: 160, show: false },
        () =>
          createElement(ChildProbe, {
            label: 'Closed Early',
            onMount: () => {
              earlyMounted += 1
            },
            onUnmount: () => {
              earlyUnmounted += 1
            },
          }),
      )
      early.destroy()
      // A window opened afterwards mounts later, so once it has, React has dealt with the closed one.
      const later = createDesktopWindow(
        { title: 'SelfTest Opened Later', width: 240, height: 160, show: false },
        () =>
          createElement(ChildProbe, {
            label: 'Opened Later',
            onMount: () => {
              laterMounted += 1
            },
            onUnmount: () => {},
          }),
      )
      const laterMountedOk = await waitUntil(() => laterMounted === 1)
      const settled = await waitUntil(() => earlyMounted === earlyUnmounted)
      later.destroy()

      // The other order: the content destroys its own window from a mount effect, which runs after the first render
      // and before the window's own effect. It mounted once, so it must unmount once.
      let selfMounted = 0
      let selfUnmounted = 0
      const closesItself: { window?: DesktopWindow } = {}
      function ClosesItself() {
        useEffect(() => {
          selfMounted += 1
          closesItself.window?.destroy()
          return () => {
            selfUnmounted += 1
          }
        }, [])
        return null
      }
      closesItself.window = createDesktopWindow({ title: 'SelfTest Closes Itself', width: 240, height: 160, show: false }, () =>
        createElement(ClosesItself),
      )
      const selfSettled = await waitUntil(() => selfMounted === 1 && selfUnmounted === 1)

      outcomes.push({
        name: 'desktop.window.closedBeforeMountLeavesNothingMounted',
        passed: laterMountedOk && settled && selfSettled,
        detail: `laterMounted=${laterMounted} earlyMounted=${earlyMounted} earlyUnmounted=${earlyUnmounted} closesItself=${selfMounted}/${selfUnmounted}`,
      })
    } catch (error) {
      outcomes.push({
        name: 'desktop.window.closedBeforeMountLeavesNothingMounted',
        passed: false,
        detail: String(error),
      })
    }

    // 2. Clipboard on isolated private pasteboard (never touches user clipboard).
    try {
      const cb = new DesktopClipboard('nitro-selftest-private-pasteboard')
      cb.clear()
      const count0 = cb.changeCount

      cb.setText('hello nitro desktop')
      const count1 = cb.changeCount
      const textRead = cb.getText()

      cb.setHtml('<strong>rich</strong>', 'rich')
      const htmlRead = cb.getHtml()
      const htmlFallbackText = cb.getText()

      const img = await sampleImageLoader.loadImage()
      cb.setImage(img)
      const imgRead = cb.getImage()
      const imgOk = imgRead !== undefined && imgRead.width > 0 && imgRead.height > 0

      cb.setFiles(['/tmp'])
      const filesRead = cb.getFiles()
      const filesOk = filesRead.length === 1 && filesRead[0]?.includes('tmp') === true

      cb.clear()
      const clearedText = cb.getText()

      const passed =
        count1 > count0 &&
        textRead === 'hello nitro desktop' &&
        htmlRead === '<strong>rich</strong>' &&
        htmlFallbackText === 'rich' &&
        imgOk &&
        filesOk &&
        clearedText === undefined

      outcomes.push({
        name: 'desktop.clipboard.privateRoundTrip',
        passed: passed,
        detail: `changeCount=${count0}->${count1}, text='${textRead ?? ''}', html='${htmlRead ?? ''}', img=${imgOk}, files=${JSON.stringify(filesRead)}, cleared=${clearedText === undefined}`,
      })
    } catch (error) {
      outcomes.push({
        name: 'desktop.clipboard.privateRoundTrip',
        passed: false,
        detail: String(error),
      })
    }

    // 3. Notifications (never prompts for permission in tests; honest error when unauthorized).
    try {
      const perm = await DesktopNotifications.getPermissionStatus()
      const validPerm =
        perm === 'notDetermined' ||
        perm === 'denied' ||
        perm === 'authorized' ||
        perm === 'provisional' ||
        perm === 'unavailable'
      const clickSub = DesktopNotifications.onClick(() => {})
      clickSub.remove()

      let showRejectedHonestly = false
      let showDetail = ''
      if (perm !== 'authorized') {
        try {
          await DesktopNotifications.show({
            id: 'selftest-notif',
            title: 'SelfTest',
            body: 'Should report unauthorized honestly',
          })
          showDetail = 'unexpectedly succeeded while unauthorized'
        } catch (err) {
          showRejectedHonestly = true
          showDetail = String(err)
        }
      } else {
        showRejectedHonestly = true
        showDetail = 'permission already authorized'
      }

      outcomes.push({
        name: 'desktop.notifications.statusAndHonestError',
        passed: validPerm && showRejectedHonestly,
        detail: `permission=${perm}, detail=${showDetail}`,
      })
    } catch (error) {
      outcomes.push({
        name: 'desktop.notifications.statusAndHonestError',
        passed: false,
        detail: String(error),
      })
    }

    // 4. App paths, locale, accent color, reduced motion, screens, dock badge/bounce, login status, single-instance lock.
    try {
      const pathKeys: SystemPathName[] = [
        'home',
        'desktop',
        'documents',
        'downloads',
        'appData',
        'cache',
        'temp',
        'logs',
      ]
      const paths = pathKeys.map((k) => DesktopApp.getPath(k))
      const allPathsNonEmpty = paths.every((p) => p.length > 0 && p.startsWith('/'))

      const locale = DesktopApp.getLocale()
      const langs = DesktopApp.getPreferredLanguages()
      const reducedMotion = DesktopApp.isReducedMotionEnabled()
      const accent = DesktopApp.getAccentColor()
      const screens = DesktopApp.getScreens()
      const policy = DesktopApp.getActivationPolicy()
      const loginStatus = DesktopApp.getLaunchAtLoginStatus()

      DesktopApp.setDockBadge('7')
      const badgeSet = DesktopApp.getDockBadge()
      DesktopApp.setDockBadge('')
      const badgeCleared = DesktopApp.getDockBadge()

      const bounceId = DesktopApp.bounceDock('informational')
      DesktopApp.cancelBounceDock(bounceId)

      const lockName = `nitro-selftest-lock-${Date.now()}`
      const lockAcquired = DesktopApp.requestSingleInstanceLock(lockName)
      DesktopApp.releaseSingleInstanceLock()

      const validLogin =
        loginStatus === 'enabled' ||
        loginStatus === 'disabled' ||
        loginStatus === 'requiresApproval' ||
        loginStatus === 'notFound' ||
        loginStatus === 'unsupported'

      const passed =
        allPathsNonEmpty &&
        locale.length > 0 &&
        langs.length > 0 &&
        typeof reducedMotion === 'boolean' &&
        accent > 0 &&
        screens.length >= 1 &&
        (policy === 'regular' || policy === 'accessory' || policy === 'prohibited') &&
        validLogin &&
        badgeSet === '7' &&
        badgeCleared === '' &&
        lockAcquired

      outcomes.push({
        name: 'desktop.app.systemInfoAndPrimitives',
        passed: passed,
        detail: `paths=${paths.length}, locale=${locale}, langs=${langs.length}, reducedMotion=${reducedMotion}, accent=0x${accent.toString(16)}, screens=${screens.length}, policy=${policy}, login=${loginStatus}, badge=${badgeSet}->'${badgeCleared}', lock=${lockAcquired}`,
      })
    } catch (error) {
      outcomes.push({
        name: 'desktop.app.systemInfoAndPrimitives',
        passed: false,
        detail: String(error),
      })
    }

    // 5. Shortcut validation (modifier-only must throw clear error).
    try {
      let rejectedModOnly = false
      let errMsg = ''
      try {
        DesktopShortcuts.register('Cmd+Shift', () => {})
      } catch (err) {
        rejectedModOnly = true
        errMsg = String(err)
      }
      outcomes.push({
        name: 'desktop.shortcuts.rejectsModifierOnly',
        passed: rejectedModOnly,
        detail: errMsg,
      })
    } catch (error) {
      outcomes.push({
        name: 'desktop.shortcuts.rejectsModifierOnly',
        passed: false,
        detail: String(error),
      })
    }

    return outcomes
  }

  globalThis.__nitroDesktopBridge = {
    runCoreChecks: () => {
      coreChecksJson = ''
      void runCoreChecksAsync().then(
        (outcomes) => {
          coreChecksJson = JSON.stringify(outcomes)
        },
        (error) => {
          coreChecksJson = JSON.stringify([
            { name: 'desktop.coreChecks.exception', passed: false, detail: String(error) },
          ])
        },
      )
    },

    getCoreChecksJson: () => coreChecksJson,

    open20Windows: () => {
      batchWindows = []
      batchMounts = 0
      batchUnmounts = 0
      for (let i = 0; i < 20; i += 1) {
        const win = createDesktopWindow(
          {
            title: `LeakCheck #${i + 1}`,
            width: 240,
            height: 150,
            show: true,
          },
          () =>
            createElement(ChildProbe, {
              label: `Window ${i + 1}`,
              onMount: () => {
                batchMounts += 1
              },
              onUnmount: () => {
                batchUnmounts += 1
              },
            }),
        )
        batchWindows.push(win)
      }
      return JSON.stringify({
        openCount: DesktopWindowManager.getOpenWindowCount(),
        liveNativeCount: DesktopWindowManager.getLiveNativeWindowCount(),
        mountCount: batchMounts,
      })
    },

    close20Windows: () => {
      const toClose = batchWindows
      batchWindows = []
      for (const win of toClose) {
        win.destroy()
      }
      return JSON.stringify({
        openCount: DesktopWindowManager.getOpenWindowCount(),
        unmountCount: batchUnmounts,
      })
    },

    get20WindowCounts: () => {
      return JSON.stringify({
        openCount: DesktopWindowManager.getOpenWindowCount(),
        liveNativeCount: DesktopWindowManager.getLiveNativeWindowCount(),
        mountCount: batchMounts,
        unmountCount: batchUnmounts,
      })
    },

    installTestMenus: () => {
      menuPingHits = 0
      dockMenuHits = 0
      contextMenuHits = 0
      DesktopMenu.setApplicationMenu(
        [
          {
            id: 'app',
            label: 'NitroUI',
            submenu: [
              { id: 'app.about', role: 'about' },
              { id: 'app.sep', type: 'separator' },
              { id: 'app.quit', role: 'quit' },
            ],
          },
          {
            id: 'testMenu',
            label: 'TestActions',
            submenu: [
              {
                id: 'test.ping',
                label: 'Ping Action',
                shortcut: 'CmdOrCtrl+Shift+P',
                onClick: () => {
                  menuPingHits += 1
                },
              },
              { id: 'test.sep', type: 'separator' },
              {
                id: 'test.toggle',
                label: 'Toggleable Item',
                checked: false,
                enabled: true,
              },
              {
                id: 'test.disabled',
                label: 'Always Disabled',
                enabled: false,
              },
            ],
          },
        ],
        { mergeDefaultEditMenu: true },
      )
      DesktopMenu.setDockMenu([
        {
          id: 'dock.ping',
          label: 'Dock Ping',
          onClick: () => {
            dockMenuHits += 1
          },
        },
      ])
      return 'ok'
    },

    updateTestMenuItem: () => {
      DesktopMenu.updateMenuItem('test.toggle', {
        label: 'Updated Toggle Item',
        checked: true,
        enabled: false,
      })
      return 'ok'
    },

    getMenuCounts: () => {
      return JSON.stringify({
        menuPingHits: menuPingHits,
        dockMenuHits: dockMenuHits,
        contextMenuHits: contextMenuHits,
      })
    },

    showTestContextMenu: () => {
      DesktopMenu.showContextMenu(
        [
          {
            id: 'ctx.hit',
            label: 'Context Hit',
            onClick: () => {
              contextMenuHits += 1
            },
          },
          { id: 'ctx.sep', type: 'separator' },
          { id: 'ctx.disabled', label: 'Context Disabled', enabled: false },
        ],
        { x: 40, y: 40 },
      )
      return 'ok'
    },

    cleanupTestMenus: () => {
      DesktopMenu.clearDockMenu()
      DesktopMenu.resetApplicationMenu()
      resetPersistedMenusScreenStateForTest()
      return 'ok'
    },

    tryUpdateMenuItem: (id: string) => {
      return DesktopMenu.updateMenuItem(id, { checked: true }) ? 'true' : 'false'
    },

    createTestTray: () => {
      trayClickCount = 0
      trayClickButtons = []
      trayMenuItemHits = 0
      const tray = new DesktopTray({
        title: 'NitroSelfTest',
        tooltip: 'Self Test Tray Tooltip',
        symbolName: 'star.fill',
        isTemplate: true,
      })
      tray.setOnClick((button) => {
        trayClickCount += 1
        trayClickButtons.push(button)
      })
      tray.setMenu([
        {
          id: 'tray.item',
          label: 'Tray Item',
          onClick: () => {
            trayMenuItemHits += 1
          },
        },
        {
          id: 'tray.disabled',
          label: 'Tray Disabled',
          enabled: false,
        },
      ])
      activeTray = tray
      return 'ok'
    },

    clearTestTrayMenu: () => {
      activeTray?.clearMenu()
      return 'ok'
    },

    createDynamicTestTray: () => {
      activeTray?.remove()
      trayClickCount = 0
      trayClickButtons = []
      trayMenuItemHits = 0
      const tray = new DesktopTray({
        title: 'NitroDynamicTray',
        tooltip: 'Dynamic Tray Menu Test',
        symbolName: 'star',
        isTemplate: true,
      })
      tray.setMenu([{ id: 'dyn.initial', label: 'Initial Item' }])
      tray.setOnClick((button) => {
        trayClickCount += 1
        trayClickButtons.push(button)
        tray.setMenu([
          {
            id: 'dyn.updated',
            label: `Updated #${trayClickCount} (${button})`,
            onClick: () => {
              trayMenuItemHits += 1
            },
          },
        ])
      })
      activeTray = tray
      return 'ok'
    },

    getTrayState: () => {
      return JSON.stringify({
        clicks: trayClickCount,
        buttons: trayClickButtons,
        menuItemHits: trayMenuItemHits,
        isRemoved: activeTray?.isRemoved ?? true,
      })
    },

    removeTestTray: () => {
      const tray = activeTray
      activeTray = undefined
      if (tray !== undefined) {
        tray.remove()
      }
      return JSON.stringify({
        clicks: trayClickCount,
        buttons: trayClickButtons,
        menuItemHits: trayMenuItemHits,
        isRemoved: tray?.isRemoved ?? true,
      })
    },

    getDockBadge: () => {
      return DesktopApp.getDockBadge()
    },

    setupNotificationClickProbe: () => {
      notifClickSub?.remove()
      notifClickEvents = []
      notifClickSub = DesktopNotifications.onClick((event) => {
        notifClickEvents.push({ id: event.id, actionId: event.actionId })
      })
      return 'ok'
    },

    getNotificationClickEvents: () => {
      return JSON.stringify(notifClickEvents)
    },

    cleanupNotificationClickProbe: () => {
      notifClickSub?.remove()
      notifClickSub = undefined
      return 'ok'
    },

    openDialogHostWindow: () => {
      dialogResults.open = ''
      dialogResults.save = ''
      dialogResults.message = ''
      dialogHostWindow = createDesktopWindow(
        { title: 'Dialog Sheet Host', width: 380, height: 220, show: true },
        () => createElement(View, { layout: { flex: 1 } }),
      )
      return dialogHostWindow.id
    },

    startSheetOpenDialog: () => {
      dialogResults.open = ''
      void DesktopDialog.showOpenDialog({
        title: 'SelfTest Open Sheet',
        allowsMultipleSelection: true,
        filters: [{ name: 'Text', extensions: ['txt', 'md'] }],
        parentWindow: dialogHostWindow,
      }).then((res) => {
        dialogResults.open = JSON.stringify(res)
      })
      return 'started'
    },

    startSheetSaveDialog: () => {
      dialogResults.save = ''
      void DesktopDialog.showSaveDialog({
        title: 'SelfTest Save Sheet',
        defaultFileName: 'report.txt',
        filters: [{ name: 'Text', extensions: ['txt'] }],
        parentWindow: dialogHostWindow,
      }).then((res) => {
        dialogResults.save = JSON.stringify(res)
      })
      return 'started'
    },

    startSheetMessageBox: () => {
      dialogResults.message = ''
      void DesktopDialog.showMessageBox({
        title: 'SelfTest Alert',
        message: 'Confirm programmatic sheet dismissal',
        style: 'warning',
        buttons: ['Confirm', 'Cancel'],
        parentWindow: dialogHostWindow,
      }).then((res) => {
        dialogResults.message = JSON.stringify(res)
      })
      return 'started'
    },

    getDialogResult: (kind: string) => {
      return dialogResults[kind] ?? ''
    },

    closeDialogHostWindow: () => {
      dialogHostWindow?.destroy()
      dialogHostWindow = undefined
      return 'ok'
    },

    registerTestShortcut: () => {
      testShortcutHits = 0
      const accel = 'CmdOrCtrl+Shift+Alt+F12'
      testShortcutId = DesktopShortcuts.register(accel, () => {
        testShortcutHits += 1
      })
      return JSON.stringify({
        id: testShortcutId,
        registered: DesktopShortcuts.isRegistered(accel),
      })
    },

    getShortcutHits: () => {
      return JSON.stringify({
        id: testShortcutId ?? '',
        hits: testShortcutHits,
        registered: DesktopShortcuts.isRegistered('CmdOrCtrl+Shift+Alt+F12'),
      })
    },

    unregisterTestShortcut: () => {
      const id = testShortcutId
      testShortcutId = undefined
      if (id !== undefined) {
        DesktopShortcuts.unregister(id)
      }
      return JSON.stringify({
        registered: DesktopShortcuts.isRegistered('CmdOrCtrl+Shift+Alt+F12'),
        hits: testShortcutHits,
      })
    },

    setupAppEventListeners: () => {
      receivedOpenFiles = []
      receivedOpenUrls = []
      receivedPowerEvents = []
      appSubs.push(
        DesktopApp.onOpenFiles((files) => {
          receivedOpenFiles.push(...files)
        }),
      )
      appSubs.push(
        DesktopApp.onOpenUrl((url) => {
          receivedOpenUrls.push(url)
        }),
      )
      appSubs.push(
        DesktopApp.onPowerEvent((event) => {
          receivedPowerEvents.push(event)
        }),
      )
      appSubs.push(DesktopApp.onScreensChanged(() => {}))
      DesktopApp.setShouldQuitHandler(() => false)
      DesktopWindowManager.setLastWindowClosePolicy('quit')
      return 'ok'
    },

    getAppEvents: () => {
      return JSON.stringify({
        openFiles: receivedOpenFiles,
        openUrls: receivedOpenUrls,
        powerEvents: receivedPowerEvents,
      })
    },

    resetAppEventListeners: () => {
      for (const sub of appSubs) {
        sub.remove()
      }
      appSubs = []
      DesktopApp.setShouldQuitHandler(undefined)
      DesktopWindowManager.setLastWindowClosePolicy('keepRunning')
      return 'ok'
    },

    startShellTrashAndRecent: (tempFilePath: string) => {
      shellTrashResult = ''
      DesktopApp.addRecentDocument(tempFilePath)
      DesktopApp.clearRecentDocuments()

      void (async () => {
        let invalidUrlThrew = false
        try {
          await DesktopShell.openUrl('not-a-valid-url-with-no-scheme')
        } catch {
          invalidUrlThrew = true
        }

        let missingPathThrew = false
        try {
          await DesktopShell.openPath('/tmp/nitro-definitely-does-not-exist-999999')
        } catch {
          missingPathThrew = true
        }

        let missingRevealThrew = false
        try {
          DesktopShell.revealInFileManager('/tmp/nitro-definitely-does-not-exist-999999')
        } catch {
          missingRevealThrew = true
        }

        let trashedPath = ''
        let trashError = ''
        try {
          trashedPath = await DesktopShell.moveToTrash(tempFilePath)
        } catch (err) {
          trashError = String(err)
        }

        shellTrashResult = JSON.stringify({
          trashedPath: trashedPath,
          trashError: trashError,
          invalidUrlThrew: invalidUrlThrew,
          missingPathThrew: missingPathThrew,
          missingRevealThrew: missingRevealThrew,
        })
      })()
      return 'started'
    },

    getShellTrashResult: () => shellTrashResult,

    openQuitTestWindows: (count: number) => {
      for (let i = 0; i < count; i += 1) {
        const win = createDesktopWindow(
          {
            title: `Quit Test Window ${i + 1}`,
            width: 300,
            height: 200,
            show: true,
          },
          () => createElement(View, { layout: { flex: 1 } }),
        )
        batchWindows.push(win)
      }
      return String(DesktopWindowManager.getOpenWindowCount())
    },

    setLastWindowClosePolicyForTest: (policy: 'quit' | 'keepRunning') => {
      DesktopWindowManager.setLastWindowClosePolicy(policy)
      return DesktopWindowManager.getLastWindowClosePolicy()
    },
  }
}
