import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createDesktopWindow,
  DesktopApp,
  DesktopDialog,
  DesktopMenu,
  DesktopTray,
  isMacOS,
  useDesktopInteraction,
  type DesktopInteractionOptions,
  type DesktopWindow,
} from 'nitro-ui-desktop'
import { ScrollView, ScrollViewContent, Text, View, type ViewRef } from 'nitro-ui-renderer'
import { Card, SectionHeading } from '../components/DemoPrimitives'
import { Button, PopUpButton, Switch, type SelectOption } from '../controls'
import { glassScreenTitle } from './LiquidGlassScreen'
import type { DemoTheme } from '../theme'

/** What each system calls the same thing. */
const names = isMacOS()
  ? { tray: 'Status Item', badge: 'Dock Badge', fileManager: 'Finder', messageBox: 'Alert Sheet', messageBoxKind: 'a sheet' }
  : { tray: 'Tray Icon', badge: 'Taskbar Badge', fileManager: 'File Explorer', messageBox: 'Message Box', messageBoxKind: 'a message box' }

const badgeOptions: SelectOption[] = [
  { id: 'none', label: 'No Badge' },
  { id: '3', label: 'Badge 3' },
  { id: '12', label: 'Badge 12' },
]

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
      <Text fontSize={17} fontWeight="bold" color={theme.textPrimary}>
        Companion Window
      </Text>
      <Text fontSize={12} color={theme.textSecondary}>
        Independent window with its own React tree sharing state with the main window.
      </Text>
      <Text fontSize={13} fontWeight="semibold" color={theme.accent}>
        {`Pings sent: ${localClicks}`}
      </Text>
      <View layout={{ flexDirection: 'row', gap: 8 }}>
        <Button
          title="Ping Main Window"
          variant="default"
          onPress={() => {
            setLocalClicks((value) => value + 1)
            onPingMain()
          }}
        />
        <Button title="Close" onPress={onCloseSelf} />
      </View>
    </View>
  )
}

export function DesktopScreen({
  theme,
  onSelectScreen,
  onRestoreAppMenu,
}: {
  theme: DemoTheme
  onSelectScreen: (id: 'home' | 'controls' | 'glass' | 'list' | 'input' | 'desktop') => void
  onRestoreAppMenu?: () => void
}) {
  const companionRef = useRef<DesktopWindow | null>(null)
  const trayRef = useRef<DesktopTray | null>(null)
  const contextZoneRef = useRef<ViewRef | null>(null)
  const dropZoneRef = useRef<ViewRef | null>(null)

  const [companionOpen, setCompanionOpen] = useState(false)
  const [companionPings, setCompanionPings] = useState(0)
  const [trayActive, setTrayActive] = useState(false)
  const [menuLog, setMenuLog] = useState('View menu shortcuts active in the menu bar.')
  const [contextLog, setContextLog] = useState('Right-click here to open a native menu.')
  const [badgeId, setBadgeId] = useState('none')
  const [dialogLog, setDialogLog] = useState('Choose a dialog to open.')
  const [dragHover, setDragHover] = useState(false)
  const [droppedLog, setDroppedLog] = useState(`Drop any file or text snippet from ${names.fileManager} here.`)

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
        title: 'Desktop Lab Companion',
        width: 420,
        height: 230,
        minWidth: 340,
        minHeight: 190,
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

  const setTrayEnabled = useCallback(
    (enabled: boolean) => {
      if (!enabled) {
        if (trayRef.current !== null) {
          trayRef.current.remove()
          trayRef.current = null
        }
        setTrayActive(false)
        return
      }
      if (trayRef.current !== null) {
        return
      }
      const tray = new DesktopTray({
        // A title and an SF Symbol are macOS-only: Windows shows its default icon with the tooltip.
        ...(isMacOS() ? { title: 'Lab', symbolName: 'sparkles' } : {}),
        tooltip: `Desktop Lab ${names.tray}`,
      })
      tray.setMenu([
        {
          id: 'tray-glass',
          label: glassScreenTitle,
          onClick: () => {
            onSelectScreen('glass')
          },
        },
        {
          id: 'tray-inbox',
          label: 'Inbox',
          onClick: () => {
            onSelectScreen('list')
          },
        },
        { id: 'tray-sep', type: 'separator' },
        {
          id: 'tray-remove',
          label: `Remove ${names.tray}`,
          onClick: () => {
            tray.remove()
            trayRef.current = null
            setTrayActive(false)
          },
        },
      ])
      trayRef.current = tray
      setTrayActive(true)
    },
    [onSelectScreen],
  )

  const updateBadge = useCallback((id: string) => {
    setBadgeId(id)
    DesktopApp.setDockBadge(id === 'none' ? '' : id)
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
            label: `Set ${names.badge} to "3"`,
            onClick: () => {
              updateBadge('3')
              setContextLog(`Selected: Set ${names.badge} to "3"`)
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
    [openCompanionWindow, updateBadge],
  )

  const contextInteraction = useMemo<DesktopInteractionOptions>(
    () => ({
      cursor: 'pointer',
      tooltip: 'Right-click to open a native menu',
      onSecondaryClick: (event) => {
        showContextMenu(event.x, event.y)
      },
    }),
    [showContextMenu],
  )
  useDesktopInteraction(contextZoneRef, contextInteraction)

  const dropInteraction = useMemo<DesktopInteractionOptions>(
    () => ({
      // The copy cursor is macOS-only. Windows shows its own while a file is over the zone.
      cursor: isMacOS() ? 'copy' : undefined,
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
          setDroppedLog('Drop received.')
        }
      },
    }),
    [],
  )
  useDesktopInteraction(dropZoneRef, dropInteraction)

  return (
    <ScrollView
      showsVerticalScrollIndicator={true}
      showsHorizontalScrollIndicator={false}
      contentInsetAdjustmentBehavior="never"
      layout={{ flex: 1 }}
    >
      <ScrollViewContent layout={{ padding: 22, gap: 14 }}>
        <SectionHeading
          title="Desktop Integration"
          subtitle={`Multiple windows, menus, ${names.tray.toLowerCase()}, drag and drop, dialogs, and ${names.badge.replace(/B/, 'b')}.`}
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
              <Button
                title="Open Companion Window"
                variant="default"
                onPress={openCompanionWindow}
              />
              {companionOpen ? (
                <Button title="Close Companion" onPress={closeCompanionWindow} />
              ) : null}
            </View>
          </Card>

          <Card theme={theme} flex={1} gap={10}>
            <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
              {`Menu Bar & ${names.tray}`}
            </Text>
            <Text fontSize={12} color={theme.textSecondary}>
              {menuLog}
            </Text>
            <View layout={{ flexDirection: 'row', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Switch
                  value={trayActive}
                  onValueChange={(next) => {
                    setTrayEnabled(next)
                  }}
                />
                <Text fontSize={12} color={theme.textPrimary}>
                  {trayActive ? `${names.tray} Active` : `Show ${names.tray}`}
                </Text>
              </View>
              <Button
                title="Refresh Menu Bar"
                onPress={() => {
                  onRestoreAppMenu?.()
                  setMenuLog('Menu bar refreshed with View shortcuts and Edit actions.')
                }}
              />
            </View>
          </Card>
        </View>

        <View layout={{ flexDirection: 'row', gap: 14 }}>
          <Card theme={theme} flex={1} gap={10}>
            <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
              Context Menu
            </Text>
            <View
              ref={contextZoneRef}
              style={{
                background: theme.subtleBg,
                cornerRadius: 8,
                borderColor: theme.cardBorder,
              }}
              layout={{ padding: 12, gap: 4, borderWidth: 1 }}
            >
              <Text fontSize={13} fontWeight="semibold" color={theme.textPrimary}>
                Right-Click for Native Context Menu
              </Text>
              <Text fontSize={12} color={theme.textSecondary}>
                {contextLog}
              </Text>
            </View>
            <View layout={{ flexDirection: 'row', gap: 8 }}>
              <Button
                title="Open Menu"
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
                cornerRadius: 8,
                borderColor: dragHover ? theme.success : theme.cardBorder,
              }}
              layout={{ flex: 1, minHeight: 74, padding: 12, gap: 4, borderWidth: 1, justifyContent: 'center' }}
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
              <Button
                title="Open File…"
                onPress={() => {
                  void DesktopDialog.showOpenDialog({
                    title: 'Choose a file',
                    canChooseFiles: true,
                    allowsMultipleSelection: true,
                  }).then((result) => {
                    if (result.canceled) {
                      setDialogLog('Open dialog canceled.')
                    } else {
                      setDialogLog(`Selected: ${result.paths.join(', ')}`)
                    }
                  })
                }}
              />
              <Button
                title="Save File…"
                onPress={() => {
                  void DesktopDialog.showSaveDialog({
                    title: 'Save notes',
                    defaultFileName: 'notes.txt',
                  }).then((result) => {
                    if (result.canceled) {
                      setDialogLog('Save dialog canceled.')
                    } else {
                      setDialogLog(`Save target: ${result.path ?? ''}`)
                    }
                  })
                }}
              />
              <Button
                title={names.messageBox}
                onPress={() => {
                  void DesktopDialog.showMessageBox({
                    title: 'Desktop Lab',
                    message: `Native dialog presented as ${names.messageBoxKind}.`,
                    style: 'info',
                    buttons: ['OK', 'Cancel'],
                  }).then((result) => {
                    setDialogLog(`Alert dismissed (button ${result.buttonIndex}).`)
                  })
                }}
              />
            </View>
          </Card>

          <Card theme={theme} flex={1} gap={10}>
            <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
              {names.badge}
            </Text>
            <Text fontSize={12} color={theme.textSecondary}>
              {badgeId === 'none' ? 'Current badge: None' : `Current badge: "${badgeId}"`}
            </Text>
            <View layout={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
              <PopUpButton
                options={badgeOptions}
                selectedId={badgeId}
                onSelect={(id) => {
                  updateBadge(id)
                }}
              />
              <Button
                title="Clear Badge"
                disabled={badgeId === 'none'}
                onPress={() => {
                  updateBadge('none')
                }}
              />
            </View>
          </Card>
        </View>
      </ScrollViewContent>
    </ScrollView>
  )
}
