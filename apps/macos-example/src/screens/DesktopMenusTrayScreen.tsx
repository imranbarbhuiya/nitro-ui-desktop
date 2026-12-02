import { useEffect, useMemo, useRef, useState } from 'react'
import {
  DesktopMenu,
  DesktopShortcuts,
  DesktopTray,
} from 'nitro-ui-desktop'
import { TapGestureRecognizer, Text, View, type ViewRef } from 'nitro-ui-renderer'

export function DesktopMenusTrayScreen() {
  const [menuEvents, setMenuEvents] = useState('None')
  const [checkedItem, setCheckedItem] = useState(false)
  const [trayActive, setTrayActive] = useState(false)
  const [trayClicks, setTrayClicks] = useState(0)
  const [shortcutId, setShortcutId] = useState<string | undefined>(undefined)
  const [shortcutHits, setShortcutHits] = useState(0)
  const trayRef = useRef<DesktopTray | null>(null)
  const contextAnchorRef = useRef<ViewRef | null>(null)

  useEffect(() => {
    return () => {
      trayRef.current?.remove()
      trayRef.current = null
      if (shortcutId !== undefined) {
        DesktopShortcuts.unregister(shortcutId)
      }
    }
  }, [shortcutId])

  const installMenuTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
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
                checked: checkedItem,
                onClick: () => {
                  setCheckedItem((prev) => {
                    const next = !prev
                    DesktopMenu.updateMenuItem('actions.toggle', { checked: next })
                    setMenuEvents(`Toggled check -> ${String(next)}`)
                    return next
                  })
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
      setMenuEvents('Installed App Menu (Edit menu merged)')
    }
    return [g]
  }, [checkedItem])

  const setDockMenuTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      DesktopMenu.setDockMenu([
        {
          id: 'dock.hello',
          label: 'Say Hello from Dock',
          onClick: () => {
            setMenuEvents('Dock menu item clicked')
          },
        },
      ])
      setMenuEvents('Dock menu installed')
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
      if (shortcutId !== undefined) {
        DesktopShortcuts.unregister(shortcutId)
        setShortcutId(undefined)
        setMenuEvents('Unregistered global shortcut')
      } else {
        const id = DesktopShortcuts.register('CmdOrCtrl+Shift+Alt+K', () => {
          setShortcutHits((h) => h + 1)
          setMenuEvents('Global shortcut Cmd+Shift+Alt+K fired!')
        })
        setShortcutId(id)
        setMenuEvents('Registered global shortcut Cmd+Shift+Alt+K (no Accessibility needed)')
      }
    }
    return [g]
  }, [shortcutId])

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
          {`Tray Active: ${String(trayActive)} (clicks: ${trayClicks}) | Shortcut Registered: ${String(shortcutId !== undefined)} (hits: ${shortcutHits})`}
        </Text>
        <View layout={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
          <View
            style={{ background: '#2563eb', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
            gestureRecognizers={installMenuTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              Install App Menu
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
            style={{ background: '#0284c7', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
            gestureRecognizers={setDockMenuTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              Set Dock Menu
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
