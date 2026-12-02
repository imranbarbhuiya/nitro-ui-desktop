import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createDesktopWindow,
  DesktopApp,
  DesktopDialog,
  DesktopMenu,
  DesktopTray,
  useDesktopInteraction,
  type DesktopInteractionOptions,
  type DesktopWindow,
} from 'nitro-ui-desktop'
import { ScrollView, ScrollViewContent, Text, View, type ViewRef } from 'nitro-ui-renderer'
import { Card, DemoButton, SectionHeading } from '../components/DemoPrimitives'
import type { DemoTheme } from '../theme'

function CompanionWindowView({
  theme,
  onPingMain,
  onCloseSelf,
}: {
  theme: DemoTheme
  onPingMain: () => void
  onCloseSelf: () => void
}) {
  const [localClicks, setLocalClicks] = useState(0)
  return (
    <View
      style={{ background: theme.canvasBg }}
      layout={{ flex: 1, padding: 20, gap: 14, justifyContent: 'center' }}
    >
      <Text fontSize={18} fontWeight="bold" color={theme.textPrimary}>
        Companion Inspector Window
      </Text>
      <Text fontSize={12} color={theme.textSecondary}>
        Independent native NSWindow with its own React root, sharing state updates with the primary window.
      </Text>
      <Text fontSize={13} fontWeight="semibold" color={theme.accent}>
        {`Pings sent from companion: ${localClicks}`}
      </Text>
      <View layout={{ flexDirection: 'row', gap: 10 }}>
        <DemoButton
          label="Ping Main Window"
          variant="primary"
          theme={theme}
          onPress={() => {
            setLocalClicks((value) => value + 1)
            onPingMain()
          }}
        />
        <DemoButton
          label="Close"
          theme={theme}
          onPress={onCloseSelf}
        />
      </View>
    </View>
  )
}

export function DesktopScreen({
  theme,
  onSelectScreen,
}: {
  theme: DemoTheme
  onSelectScreen: (id: 'home' | 'glass' | 'list' | 'input' | 'desktop') => void
}) {
  const companionRef = useRef<DesktopWindow | null>(null)
  const trayRef = useRef<DesktopTray | null>(null)
  const contextZoneRef = useRef<ViewRef | null>(null)
  const dropZoneRef = useRef<ViewRef | null>(null)

  const [companionOpen, setCompanionOpen] = useState(false)
  const [companionPings, setCompanionPings] = useState(0)
  const [trayActive, setTrayActive] = useState(false)
  const [menuLog, setMenuLog] = useState('Default macOS menu bar active')
  const [contextLog, setContextLog] = useState('Right-click the card below to open a native NSMenu')
  const [badgeLabel, setBadgeLabel] = useState('')
  const [dialogLog, setDialogLog] = useState('No dialog invoked yet')
  const [dragHover, setDragHover] = useState(false)
  const [droppedLog, setDroppedLog] = useState('Drop any file or text snippet from Finder here')

  useEffect(() => {
    return () => {
      if (trayRef.current !== null) {
        trayRef.current.remove()
        trayRef.current = null
      }
      if (companionRef.current !== null) {
        companionRef.current.close()
        companionRef.current = null
      }
      DesktopApp.setDockBadge('')
    }
  }, [])

  const openCompanionWindow = useCallback(() => {
    if (companionRef.current !== null && companionRef.current.isVisible) {
      companionRef.current.focus()
      return
    }
    const win = createDesktopWindow(
      {
        title: 'NitroUI Desktop Lab Inspector',
        width: 420,
        height: 240,
        minWidth: 340,
        minHeight: 200,
        resizable: true,
        titleBarStyle: 'default',
      },
      (desktopWin) => (
        <CompanionWindowView
          theme={theme}
          onPingMain={() => {
            setCompanionPings((value) => value + 1)
          }}
          onCloseSelf={() => {
            desktopWin.close()
          }}
        />
      ),
    )
    win.onClose(() => {
      if (companionRef.current === win) {
        companionRef.current = null
      }
      setCompanionOpen(false)
    })
    companionRef.current = win
    setCompanionOpen(true)
  }, [theme])

  const closeCompanionWindow = useCallback(() => {
    if (companionRef.current !== null) {
      companionRef.current.close()
      companionRef.current = null
      setCompanionOpen(false)
    }
  }, [])

  const toggleTray = useCallback(() => {
    if (trayRef.current !== null) {
      trayRef.current.remove()
      trayRef.current = null
      setTrayActive(false)
      return
    }
    const tray = new DesktopTray({
      title: 'Lab',
      symbolName: 'sparkles',
      tooltip: 'NitroUI Desktop Lab Status Item',
    })
    tray.setMenu(
      [
        {
          id: 'tray-home',
          label: 'Jump to Home',
          onClick: () => {
            onSelectScreen('home')
          },
        },
        {
          id: 'tray-glass',
          label: 'Jump to Liquid Glass',
          onClick: () => {
            onSelectScreen('glass')
          },
        },
        { id: 'tray-sep', type: 'separator' },
        {
          id: 'tray-remove',
          label: 'Remove Tray Item',
          onClick: () => {
            tray.remove()
            trayRef.current = null
            setTrayActive(false)
          },
        },
      ],
    )
    trayRef.current = tray
    setTrayActive(true)
  }, [onSelectScreen])

  const applyCustomMenuBar = useCallback(() => {
    DesktopMenu.setApplicationMenu(
      [
        {
          id: 'lab-menu',
          label: 'Lab',
          submenu: [
            {
              id: 'lab-ping',
              label: 'Trigger Lab Action',
              shortcut: 'CmdOrCtrl+Shift+L',
              onClick: () => {
                setMenuLog('Menu bar action triggered: Lab → Trigger Lab Action')
              },
            },
            { id: 'lab-sep', type: 'separator' },
            {
              id: 'lab-badge',
              label: 'Clear Dock Badge',
              onClick: () => {
                DesktopApp.setDockBadge('')
                setBadgeLabel('')
                setMenuLog('Cleared Dock badge from menu bar')
              },
            },
          ],
        },
      ],
      { mergeDefaultEditMenu: true },
    )
    setMenuLog('Installed custom "Lab" menu while preserving standard Edit & Window menus')
  }, [])

  const showContextMenu = useCallback(
    (x = 18, y = 18) => {
      DesktopMenu.showContextMenu(
        [
          {
            id: 'ctx-inspect',
            label: 'Inspect Active Screen',
            onClick: () => {
              setContextLog('Selected: Inspect Active Screen')
            },
          },
          {
            id: 'ctx-open-companion',
            label: 'Open Companion Window',
            onClick: () => {
              setContextLog('Selected: Open Companion Window')
              openCompanionWindow()
            },
          },
          { id: 'ctx-sep', type: 'separator' },
          {
            id: 'ctx-badge',
            label: 'Set Dock Badge to "1"',
            onClick: () => {
              DesktopApp.setDockBadge('1')
              setBadgeLabel('1')
              setContextLog('Selected: Set Dock Badge to "1"')
            },
          },
        ],
        {
          x: x,
          y: y,
          view: contextZoneRef.current ?? undefined,
        },
      )
    },
    [openCompanionWindow],
  )

  const contextInteraction = useMemo<DesktopInteractionOptions>(
    () => ({
      cursor: 'pointer',
      tooltip: 'Right-click to open native NSMenu',
      onSecondaryClick: (event) => {
        showContextMenu(event.x, event.y)
      },
    }),
    [showContextMenu],
  )
  useDesktopInteraction(contextZoneRef, contextInteraction)

  const dropInteraction = useMemo<DesktopInteractionOptions>(
    () => ({
      cursor: 'copy',
      tooltip: 'Drop files or text snippets here',
      acceptsDrop: true,
      onDragHoverChange: (over: boolean) => {
        setDragHover(over)
      },
      onDrop: (event: { text?: string; files: string[] }) => {
        if (event.files.length > 0) {
          setDroppedLog(`Dropped ${event.files.length} file(s): ${event.files.join(', ')}`)
        } else if (event.text !== undefined) {
          setDroppedLog(`Dropped text: "${event.text}"`)
        } else {
          setDroppedLog('Drop received (empty payload)')
        }
      },
    }),
    [],
  )
  useDesktopInteraction(dropZoneRef, dropInteraction)

  const updateBadge = useCallback((next: string) => {
    DesktopApp.setDockBadge(next)
    setBadgeLabel(next)
  }, [])

  return (
    <ScrollView
      showsVerticalScrollIndicator={true}
      showsHorizontalScrollIndicator={false}
      contentInsetAdjustmentBehavior="never"
      layout={{ flex: 1 }}
    >
      <ScrollViewContent layout={{ padding: 24, gap: 16 }}>
        <SectionHeading
          title="macOS Desktop Integration"
          subtitle="Multi-window React roots, application & context menus, status bar tray, drag-and-drop, native dialogs, and Dock badge."
          theme={theme}
        />

        <View layout={{ flexDirection: 'row', gap: 14 }}>
          <Card theme={theme} flex={1} gap={10}>
            <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
              Second Window
            </Text>
            <Text fontSize={12} color={theme.textSecondary}>
              {`Status: ${companionOpen ? 'Open' : 'Closed'} · Pings received: ${companionPings}`}
            </Text>
            <View layout={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <DemoButton
                label="Open Companion Window"
                variant="primary"
                compact={true}
                theme={theme}
                onPress={openCompanionWindow}
              />
              {companionOpen ? (
                <DemoButton
                  label="Close Companion"
                  compact={true}
                  theme={theme}
                  onPress={closeCompanionWindow}
                />
              ) : null}
            </View>
          </Card>

          <Card theme={theme} flex={1} gap={10}>
            <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
              Menu Bar & Tray
            </Text>
            <Text fontSize={12} color={theme.textSecondary}>
              {menuLog}
            </Text>
            <View layout={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <DemoButton
                label="Update App Menu"
                compact={true}
                theme={theme}
                onPress={applyCustomMenuBar}
              />
              <DemoButton
                label={trayActive ? 'Remove Tray Item' : 'Add Tray Item'}
                active={trayActive}
                compact={true}
                theme={theme}
                onPress={toggleTray}
              />
            </View>
          </Card>
        </View>

        <View layout={{ flexDirection: 'row', gap: 14 }}>
          <Card theme={theme} flex={1} gap={10}>
            <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
              Native Context Menu
            </Text>
            <View
              ref={contextZoneRef}
              style={{
                background: theme.subtleBg,
                cornerRadius: 10,
                borderColor: theme.cardBorder,
              }}
              layout={{ padding: 14, gap: 6, borderWidth: 1 }}
            >
              <Text fontSize={13} fontWeight="semibold" color={theme.textPrimary}>
                Right-Click for Native Context Menu
              </Text>
              <Text fontSize={12} color={theme.textSecondary}>
                {contextLog}
              </Text>
            </View>
            <View layout={{ flexDirection: 'row', gap: 8 }}>
              <DemoButton
                label="Popup Menu"
                compact={true}
                theme={theme}
                onPress={() => {
                  showContextMenu(18, 18)
                }}
              />
            </View>
          </Card>

          <Card theme={theme} flex={1} gap={10}>
            <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
              File & Text Drop Zone
            </Text>
            <View
              ref={dropZoneRef}
              style={{
                background: dragHover ? theme.successSoft : theme.subtleBg,
                cornerRadius: 10,
                borderColor: dragHover ? theme.success : theme.cardBorder,
              }}
              layout={{ flex: 1, minHeight: 74, padding: 14, gap: 6, borderWidth: 1, justifyContent: 'center' }}
            >
              <Text fontSize={13} fontWeight="semibold" color={dragHover ? theme.success : theme.textPrimary}>
                {dragHover ? 'Release to Drop' : 'Drop Files or Text Here'}
              </Text>
              <Text fontSize={12} color={theme.textSecondary}>
                {droppedLog}
              </Text>
            </View>
          </Card>
        </View>

        <View layout={{ flexDirection: 'row', gap: 14 }}>
          <Card theme={theme} flex={1} gap={10}>
            <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
              Native Dialogs
            </Text>
            <Text fontSize={12} color={theme.textSecondary}>
              {dialogLog}
            </Text>
            <View layout={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <DemoButton
                label="Open File…"
                compact={true}
                theme={theme}
                onPress={() => {
                  void DesktopDialog.showOpenDialog({
                    title: 'Choose a file',
                    canChooseFiles: true,
                    allowsMultipleSelection: true,
                  }).then((result) => {
                    if (result.canceled) {
                      setDialogLog('Open dialog canceled')
                    } else {
                      setDialogLog(`Selected: ${result.paths.join(', ')}`)
                    }
                  })
                }}
              />
              <DemoButton
                label="Save File…"
                compact={true}
                theme={theme}
                onPress={() => {
                  void DesktopDialog.showSaveDialog({
                    title: 'Export lab notes',
                    defaultFileName: 'lab-notes.txt',
                  }).then((result) => {
                    if (result.canceled) {
                      setDialogLog('Save dialog canceled')
                    } else {
                      setDialogLog(`Save target: ${result.path ?? ''}`)
                    }
                  })
                }}
              />
              <DemoButton
                label="Message Box"
                compact={true}
                theme={theme}
                onPress={() => {
                  void DesktopDialog.showMessageBox({
                    title: 'NitroUI Desktop Lab',
                    message: 'Native NSAlert sheet running on AppKit.',
                    style: 'info',
                    buttons: ['OK', 'Cancel'],
                  }).then((result) => {
                    setDialogLog(`Alert dismissed (button index ${result.buttonIndex})`)
                  })
                }}
              />
            </View>
          </Card>

          <Card theme={theme} flex={1} gap={10}>
            <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
              Dock Badge
            </Text>
            <Text fontSize={12} color={theme.textSecondary}>
              {badgeLabel === '' ? 'Current badge: None' : `Current badge: "${badgeLabel}"`}
            </Text>
            <View layout={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <DemoButton
                label="Badge 3"
                compact={true}
                active={badgeLabel === '3'}
                theme={theme}
                onPress={() => {
                  updateBadge('3')
                }}
              />
              <DemoButton
                label="Badge 12"
                compact={true}
                active={badgeLabel === '12'}
                theme={theme}
                onPress={() => {
                  updateBadge('12')
                }}
              />
              <DemoButton
                label="Clear Badge"
                compact={true}
                theme={theme}
                onPress={() => {
                  updateBadge('')
                }}
              />
            </View>
          </Card>
        </View>
      </ScrollViewContent>
    </ScrollView>
  )
}
