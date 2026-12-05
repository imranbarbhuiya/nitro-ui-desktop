import { useEffect, useMemo, useRef, useState } from 'react'
import {
  DesktopMenu,
  DesktopShortcuts,
  DesktopTray,
} from 'nitro-ui-desktop'
import { TapGestureRecognizer, Text, View, type ViewRef } from 'nitro-ui-renderer'

let persistedAppMenuInstalled = false
let persistedDockMenuInstalled = false
let persistedCheckedItem = false

export function resetPersistedMenusScreenStateForTest(): void {
  persistedAppMenuInstalled = false
  persistedDockMenuInstalled = false
  persistedCheckedItem = false
}

export function DesktopMenusTrayScreen() {
  const [menuEvents, setMenuEvents] = useState('None')
  const [appMenuInstalled, setAppMenuInstalled] = useState(() => persistedAppMenuInstalled)
  const [dockMenuInstalled, setDockMenuInstalled] = useState(() => persistedDockMenuInstalled)
  const [trayActive, setTrayActive] = useState(false)
  const [trayClicks, setTrayClicks] = useState(0)
  const [shortcutId, setShortcutId] = useState<string | undefined>(undefined)
  const [shortcutHits, setShortcutHits] = useState(0)
  const appMenuInstalledRef = useRef(persistedAppMenuInstalled)
  const dockMenuInstalledRef = useRef(persistedDockMenuInstalled)
  const checkedItemRef = useRef(persistedCheckedItem)
  const trayRef = useRef<DesktopTray | null>(null)
  const shortcutIdRef = useRef<string | undefined>(undefined)
  const contextAnchorRef = useRef<ViewRef | null>(null)

  useEffect(() => {
    return () => {
      trayRef.current?.remove()
      trayRef.current = null
      if (shortcutIdRef.current !== undefined) {
        DesktopShortcuts.unregister(shortcutIdRef.current)
        shortcutIdRef.current = undefined
      }
    }
  }, [])

  const toggleAppMenuTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      if (appMenuInstalledRef.current) {
        DesktopMenu.resetApplicationMenu()
        appMenuInstalledRef.current = false
        persistedAppMenuInstalled = false
        setAppMenuInstalled(false)
        setMenuEvents('Restored default App Menu')
      } else {
        DesktopMenu.setApplicationMenu(
          [
            {
              id: 'app',
              label: 'NitroUI',
              submenu: [
                { id: 'app.about', role: 'about' },
                { id: 'app.sep1', type: 'separator' },
                { id: 'app.hide', role: 'hide' },
                { id: 'app.quit', role: 'quit' },
              ],
            },
            {
              id: 'actions',
              label: 'Actions',
              submenu: [
                {
                  id: 'actions.ping',
                  label: 'Ping from Menu',
                  shortcut: 'CmdOrCtrl+Shift+P',
                  onClick: () => {
                    setMenuEvents('Menu item: actions.ping clicked')
                  },
                },
                {
                  id: 'actions.toggle',
                  label: 'Toggle Checkmark',
                  checked: checkedItemRef.current,
                  onClick: () => {
                    const next = !checkedItemRef.current
                    checkedItemRef.current = next
                    persistedCheckedItem = next
                    DesktopMenu.updateMenuItem('actions.toggle', { checked: next })
                    setMenuEvents(`Toggled check -> ${String(next)}`)
                  },
                },
                { id: 'actions.sep', type: 'separator' },
                { id: 'actions.disabled', label: 'Disabled Action', enabled: false },
              ],
            },
            {
              id: 'window',
              label: 'Window',
              submenu: [
                { id: 'window.minimize', role: 'minimize' },
                { id: 'window.close', role: 'close' },
              ],
            },
          ],
          { mergeDefaultEditMenu: true },
        )
        appMenuInstalledRef.current = true
        persistedAppMenuInstalled = true
        setAppMenuInstalled(true)
        setMenuEvents('Installed App Menu (Edit menu merged)')
      }
    }
    return [g]
  }, [])

  const toggleDockMenuTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      if (dockMenuInstalledRef.current) {
        DesktopMenu.clearDockMenu()
        dockMenuInstalledRef.current = false
        persistedDockMenuInstalled = false
        setDockMenuInstalled(false)
        setMenuEvents('Cleared Dock menu')
      } else {
        DesktopMenu.setDockMenu([
          {
            id: 'dock.hello',
            label: 'Say Hello from Dock',
            onClick: () => {
              setMenuEvents('Dock menu item clicked')
            },
          },
        ])
        dockMenuInstalledRef.current = true
        persistedDockMenuInstalled = true
        setDockMenuInstalled(true)
        setMenuEvents('Dock menu installed')
      }
    }
    return [g]
  }, [])

  const showContextTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      const anchor = contextAnchorRef.current ?? undefined
      DesktopMenu.showContextMenu(
        [
          {
            id: 'ctx.copyNote',
            label: 'Context Action A',
            onClick: () => {
              setMenuEvents('Context Action A selected')
            },
          },
          { id: 'ctx.sep', type: 'separator' },
          {
            id: 'ctx.actionB',
            label: 'Context Action B',
            onClick: () => {
              setMenuEvents('Context Action B selected')
            },
          },
        ],
        { x: 20, y: 20, view: anchor },
      )
    }
    return [g]
  }, [])

  const toggleTrayTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      if (trayRef.current !== null && !trayRef.current.isRemoved) {
        trayRef.current.remove()
        trayRef.current = null
        setTrayActive(false)
        setMenuEvents('Removed Tray status item')
      } else {
        const tray = new DesktopTray({
          title: 'Nitro',
          tooltip: 'NitroUI Desktop Tray',
          symbolName: 'sparkles',
          isTemplate: true,
        })
        tray.setOnClick((button) => {
          setTrayClicks((c) => c + 1)
          setMenuEvents(`Tray clicked (${button})`)
        })
        tray.setMenu([
          {
            id: 'tray.ping',
            label: 'Tray Ping',
            onClick: () => {
              setMenuEvents('Tray menu ping clicked')
            },
          },
        ])
        trayRef.current = tray
        setTrayActive(true)
        setMenuEvents('Created Tray status item')
      }
    }
    return [g]
  }, [])

  const toggleShortcutTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      if (shortcutIdRef.current !== undefined) {
        DesktopShortcuts.unregister(shortcutIdRef.current)
        shortcutIdRef.current = undefined
        setShortcutId(undefined)
        setMenuEvents('Unregistered global shortcut')
      } else {
        const id = DesktopShortcuts.register('CmdOrCtrl+Shift+Alt+K', () => {
          setShortcutHits((h) => h + 1)
          setMenuEvents('Global shortcut Cmd+Shift+Alt+K fired!')
        })
        shortcutIdRef.current = id
        setShortcutId(id)
        setMenuEvents('Registered global shortcut Cmd+Shift+Alt+K (no Accessibility needed)')
      }
    }
    return [g]
  }, [])

  return (
    <View layout={{ flex: 1, padding: 18, gap: 14 }}>
      <View
        style={{ background: '#ffffff', cornerRadius: 12, borderColor: '#d7deea' }}
        layout={{ padding: 16, gap: 12, borderWidth: 1 }}
      >
        <Text fontSize={16} fontWeight="bold" color="#0f172a">
          Menus, Dock Menu, Tray & Global Shortcuts
        </Text>
        <Text fontSize={13} color="#475569">
          {`Last Event: ${menuEvents}`}
        </Text>
        <Text fontSize={12} color="#64748b">
          {`App Menu: ${appMenuInstalled ? 'Custom' : 'Default'} | Dock Menu: ${dockMenuInstalled ? 'Set' : 'Cleared'} | Tray Active: ${String(trayActive)} (clicks: ${trayClicks}) | Shortcut Registered: ${String(shortcutId !== undefined)} (hits: ${shortcutHits})`}
        </Text>
        <View layout={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
          <View
            style={{ background: appMenuInstalled ? '#475569' : '#2563eb', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
            gestureRecognizers={toggleAppMenuTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              {appMenuInstalled ? 'Restore Default App Menu' : 'Install App Menu'}
            </Text>
          </View>
          <View
            ref={contextAnchorRef}
            style={{ background: '#4f46e5', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
            gestureRecognizers={showContextTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              Show Context Menu
            </Text>
          </View>
          <View
            style={{ background: dockMenuInstalled ? '#475569' : '#0284c7', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
            gestureRecognizers={toggleDockMenuTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              {dockMenuInstalled ? 'Clear Dock Menu' : 'Set Dock Menu'}
            </Text>
          </View>
          <View
            style={{ background: trayActive ? '#dc2626' : '#059669', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
            gestureRecognizers={toggleTrayTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              {trayActive ? 'Remove Tray Item' : 'Create Tray Item'}
            </Text>
          </View>
          <View
            style={{ background: shortcutId !== undefined ? '#b45309' : '#7c3aed', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
            gestureRecognizers={toggleShortcutTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              {shortcutId !== undefined ? 'Unregister Global Shortcut' : 'Register Global Shortcut'}
            </Text>
          </View>
        </View>
      </View>
    </View>
  )
}
