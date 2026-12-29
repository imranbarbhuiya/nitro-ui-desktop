import { createElement, useEffect, useState } from 'react'
import {
  ComboBox,
  createDesktopWindow,
  DesktopApp,
  DesktopClipboard,
  DesktopDialog,
  DesktopMenu,
  DesktopNotifications,
  DesktopShell,
  DesktopShortcuts,
  DesktopWindowManager,
  PopUpButton,
  SearchField,
  SegmentedControl,
  Slider,
  SourceList,
  WindowToolbar,
  type DesktopSubscription,
  type SourceListItem,
  type DesktopWindow,
  type TitleBarStyle,
  type WindowVibrancy,
  type ToolbarItemConfig,
} from 'nitro-ui-desktop'
import { View } from 'nitro-ui-renderer'
import { installControlFixBridge } from './controlFixChecks'

// Module constant with no `searchValue`, as in the WindowToolbar docs example.
const uncontrolledToolbarItems: ToolbarItemConfig[] = [
  { id: 'space', kind: 'flexibleSpace' },
  { id: 'search', kind: 'search', placeholder: 'Search' },
]

const reloadShortcut = 'Cmd+Alt+Shift+F8'

const toolbarSearchEvents: string[] = []
let rerenderToolbar: (() => void) | undefined

function UncontrolledToolbarFixture() {
  const [renders, setRenders] = useState(0)
  useEffect(() => {
    rerenderToolbar = () => {
      setRenders((count) => count + 1)
    }
    return () => {
      rerenderToolbar = undefined
    }
  }, [])
  return createElement(
    View,
    { layout: { flex: 1 } },
    createElement(WindowToolbar, {
      title: 'Uncontrolled Toolbar',
      subtitle: `Renders: ${renders}`,
      items: renders === 0 ? uncontrolledToolbarItems : [...uncontrolledToolbarItems],
      onSearchChange: (_id: string, text: string) => {
        toolbarSearchEvents.push(text)
      },
    }),
  )
}

const nonFiniteSegments = [
  { id: 'a', label: 'A' },
  { id: 'b', label: 'B' },
]

function NonFiniteNumbersFixture() {
  return createElement(
    View,
    { layout: { flex: 1, padding: 12, gap: 8 } },
    createElement(WindowToolbar, {
      items: [{ id: 'mode', kind: 'segmented', segments: nonFiniteSegments, selectedSegmentIndex: Number.NaN }],
    }),
    createElement(SegmentedControl, { segments: nonFiniteSegments, selectedIndex: Number.NaN }),
    createElement(SegmentedControl, {
      segments: nonFiniteSegments,
      trackingMode: 'selectAny',
      selectedIndices: [Number.POSITIVE_INFINITY, 1],
    }),
    createElement(Slider, { value: 5, tickMarks: Number.POSITIVE_INFINITY }),
  )
}

type ControlledTextMode = 'accept' | 'reject' | 'upper' | 'upperAndRebuild' | 'unmount'

const controlledText = {
  mode: 'accept' as ControlledTextMode,
  slowRenderMs: 0,
  field: '',
  toolbar: '',
  combo: '',
  fieldEvents: [] as string[],
  cancels: 0,
  /** The changes and submits of every field, in order. */
  log: [] as string[],
  reset: undefined as (() => void) | undefined,
  setField: undefined as ((text: string) => void) | undefined,
  setWholeSearch: undefined as ((whole: boolean) => void) | undefined,
  setToolbar: undefined as ((text: string) => void) | undefined,
  setToolbarControlled: undefined as ((controlled: boolean) => void) | undefined,
  rerender: undefined as (() => void) | undefined,
}
const comboSuggestions = ['apple', 'banana']

function answer(text: string): string | undefined {
  switch (controlledText.mode) {
    case 'accept':
      return text
    case 'upper':
    case 'upperAndRebuild':
      return text.toUpperCase()
    case 'unmount':
    case 'reject':
      return undefined
  }
}

function ControlledTextFixture() {
  const [field, setField] = useState('')
  const [toolbar, setToolbar] = useState('')
  const [combo, setCombo] = useState('')
  const [wholeSearch, setWholeSearch] = useState(false)
  const [fieldShown, setFieldShown] = useState(true)
  const [toolbarControlled, setToolbarControlled] = useState(true)
  const [renders, setRenders] = useState(0)
  controlledText.field = field
  controlledText.toolbar = toolbar
  controlledText.combo = combo
  if (controlledText.slowRenderMs > 0) {
    // A slow render: the main thread is busy, as with a heavy screen.
    const end = Date.now() + controlledText.slowRenderMs
    while (Date.now() < end) {}
  }
  useEffect(() => {
    controlledText.reset = () => {
      setField('')
      setToolbar('')
      setCombo('')
      setWholeSearch(false)
      setFieldShown(true)
    }
    controlledText.setField = setField
    controlledText.setWholeSearch = setWholeSearch
    controlledText.setToolbar = setToolbar
    controlledText.setToolbarControlled = setToolbarControlled
    controlledText.rerender = () => setRenders((count) => count + 1)
    return () => {
      controlledText.reset = undefined
      controlledText.setField = undefined
      controlledText.setWholeSearch = undefined
      controlledText.setToolbar = undefined
      controlledText.setToolbarControlled = undefined
      controlledText.rerender = undefined
    }
  }, [])
  const accept = (name: string, set: (text: string) => void) => (text: string) => {
    controlledText.log.push(`${name} change ${text}`)
    if (controlledText.mode === 'unmount') setFieldShown(false)
    const next = answer(text)
    if (next !== undefined) set(next)
  }
  const submit = (name: string) => (text: string) => {
    controlledText.log.push(`${name} submit ${text}`)
  }
  const extraItems: ToolbarItemConfig[] =
    controlledText.mode === 'upperAndRebuild' && toolbar !== '' ? [{ id: 'extra', kind: 'button', label: 'Extra' }] : []
  return createElement(
    View,
    { layout: { flex: 1, padding: 12, gap: 8 } },
    // A new items array on every render, as in an unmemoized toolbar.
    createElement(WindowToolbar, {
      subtitle: `Renders: ${renders}`,
      items: [
        {
          id: 'search',
          kind: 'search',
          placeholder: 'Toolbar',
          searchValue: toolbarControlled ? toolbar : undefined,
        },
        ...extraItems,
      ],
      onSearchChange: (_id: string, text: string) => accept('toolbar', setToolbar)(text),
      onSearchSubmit: (_id: string, text: string) => submit('toolbar')(text),
    }),
    fieldShown ? createElement(SearchField, {
      value: field,
      placeholder: 'Field',
      sendsWholeSearchString: wholeSearch,
      onValueChange: (text: string) => {
        controlledText.fieldEvents.push(text)
        accept('field', setField)(text)
      },
      onSubmit: submit('field'),
      onCancel: () => {
        controlledText.cancels += 1
        controlledText.log.push('field cancel')
      },
    }) : null,
    // Typeahead: the suggestions include the value, so they change with every accepted keystroke.
    createElement(ComboBox, {
      value: combo,
      items: [combo, ...comboSuggestions.filter((item) => item.startsWith(combo))],
      completes: false,
      onValueChange: accept('combo', setCombo),
      onSubmit: submit('combo'),
    }),
  )
}

const sourceListBaseItems: SourceListItem[] = [
  { id: 'sec', label: 'Library', isSection: true },
  { id: 'proj', parentId: 'sec', label: 'Projects' },
  { id: 'p1', parentId: 'proj', label: 'Alpha' },
  { id: 'p2', parentId: 'proj', label: 'Beta' },
]
let addSourceListItem: (() => void) | undefined
let rerenderSourceList: (() => void) | undefined
let setSourceListState: ((state: SourceListState) => void) | undefined

interface SourceListState {
  selectedId?: string
  disabled?: boolean
}

function SourceListFixture() {
  const [items, setItems] = useState(sourceListBaseItems)
  const [state, setState] = useState<SourceListState>({})
  const [renders, setRenders] = useState(0)
  useEffect(() => {
    addSourceListItem = () => {
      setItems((current) => [...current, { id: `p${current.length}`, parentId: 'proj', label: 'Added' }])
    }
    rerenderSourceList = () => setRenders((count) => count + 1)
    setSourceListState = setState
    return () => {
      addSourceListItem = undefined
      rerenderSourceList = undefined
      setSourceListState = undefined
    }
  }, [])
  return createElement(SourceList, {
    items,
    // A new array on every render, with the same ids.
    expandedIds: ['sec'],
    selectedId: state.selectedId,
    disabled: state.disabled,
    reorderable: true,
    tooltip: `renders ${renders}`,
    layout: { flex: 1 },
    contextMenuItems: [
      { id: 'open', type: 'normal', label: 'Open' },
      { id: 'delete', type: 'normal', label: 'Delete', enabled: false },
    ],
  })
}

let unmountChromeToolbar: (() => void) | undefined
let completeChromeToggles: (() => void) | undefined
let sidebarToggles = 0

function ChromeToolbarFixture() {
  const [mounted, setMounted] = useState(true)
  // At first one toggle has only a label and the other only a symbol.
  const [togglesComplete, setTogglesComplete] = useState(false)
  useEffect(() => {
    unmountChromeToolbar = () => {
      setMounted(false)
    }
    completeChromeToggles = () => {
      setTogglesComplete(true)
    }
    return () => {
      unmountChromeToolbar = undefined
      completeChromeToggles = undefined
    }
  }, [])
  return createElement(
    View,
    { layout: { flex: 1 } },
    mounted
      ? createElement(WindowToolbar, {
          title: 'Toolbar Title',
          toolbarStyle: 'unifiedCompact',
          items: [
            { id: 'sidebar', kind: 'sidebarToggle' },
            { id: 'tracking', kind: 'sidebarTrackingSeparator' },
            { id: 'info', kind: 'toggle', label: 'Info', symbolName: togglesComplete ? 'info.circle' : undefined },
            { id: 'pin', kind: 'toggle', label: togglesComplete ? 'Pin' : undefined, symbolName: 'pin' },
            { id: 'add', kind: 'button', label: 'Add', symbolName: 'plus' },
          ],
          onSidebarToggle: () => {
            sidebarToggles += 1
          },
        })
      : null,
  )
}

const popUpOptions = [
  { id: 'one', label: 'One' },
  { id: 'two', label: 'Two' },
]
let setPopUpSelection: ((id: string | undefined) => void) | undefined

function PopUpSelectionFixture() {
  const [selectedId, setSelectedId] = useState<string | undefined>('two')
  useEffect(() => {
    setPopUpSelection = setSelectedId
    return () => {
      setPopUpSelection = undefined
    }
  }, [])
  return createElement(
    View,
    { layout: { flex: 1, padding: 12, gap: 8 } },
    createElement(PopUpButton, { options: popUpOptions, selectedId, accessibilityLabel: 'Pop-up' }),
    createElement(PopUpButton, { options: popUpOptions, selectedId, pullsDown: true, accessibilityLabel: 'Pull-down' }),
  )
}

export interface DesktopApiFixBridge {
  openUncontrolledToolbarWindow: () => string
  rerenderUncontrolledToolbar: () => string
  getToolbarSearchEvents: () => string
  closeUncontrolledToolbarWindow: () => string
  openControlledTextWindow: () => string
  setControlledTextMode: (mode: ControlledTextMode, slowRenderMs: number) => string
  getControlledText: () => string
  resetControlledText: () => string
  getControlledTextLog: () => string
  setControlledField: (text: string) => string
  setControlledWholeSearch: (whole: boolean) => string
  setControlledToolbar: (text: string, controlled: boolean) => string
  rerenderControlledText: () => string
  closeControlledTextWindow: () => string
  openSourceListWindow: () => string
  addSourceListItem: () => string
  rerenderSourceList: () => string
  setSourceListState: (state: SourceListState) => string
  closeSourceListWindow: () => string
  openChromeToolbarWindow: () => string
  unmountChromeToolbar: () => string
  completeChromeToggles: () => string
  getSidebarToggleCount: () => string
  closeChromeToolbarWindow: () => string
  openWindowStylesWindow: () => string
  setTitleBarStyle: (style: TitleBarStyle) => string
  setVibrancy: (vibrancy: WindowVibrancy) => string
  closeWindowStylesWindow: () => string
  checkWindowGeometry: () => string
  openSheetsToClose: () => string
  closeSheetWindows: () => string
  getSheetResults: () => string
  checkCloseListenerOrder: () => string
  checkOpenWindowCountOnClose: () => string
  checkNamedPasteboard: () => string
  installAcceleratorMenu: () => string
  resetAcceleratorMenu: () => string
  installUpdatableMenu: () => string
  updateMenuItem: (id: string, patch: { label?: string; enabled?: boolean }) => string
  installShortcutMenu: () => string
  getShortcutMenuClicks: () => string
  registerCountedShortcut: () => string
  unregisterCountedShortcut: () => string
  openPopUpSelectionWindow: () => string
  setPopUpSelection: (id: string | null) => string
  closePopUpSelectionWindow: () => string
  openNonFiniteNumbersWindow: () => string
  closeNonFiniteNumbersWindow: () => string
  startShellRejectionChecks: () => string
  getShellRejectionResults: () => string
  listenForOpenEvents: () => string
  getOpenEvents: () => string
  prepareReloadCleanup: () => string
  getReloadCleanupState: () => string
}

declare global {
  var __nitroDesktopApiFixBridge: DesktopApiFixBridge | undefined
}

export function installDesktopApiFixBridge(): void {
  installControlFixBridge()
  let toolbarWindow: DesktopWindow | undefined
  let nonFiniteWindow: DesktopWindow | undefined
  let controlledTextWindow: DesktopWindow | undefined
  let sourceListWindow: DesktopWindow | undefined
  let chromeWindow: DesktopWindow | undefined
  let stylesWindow: DesktopWindow | undefined
  let popUpWindow: DesktopWindow | undefined
  let shellResults: Record<string, string> = {}
  let sheetWindows: DesktopWindow[] = []
  let sheetResults: Record<string, string> = {}
  let openSubscriptions: DesktopSubscription[] = []
  let menuClicks: string[] = []
  let countedShortcutId = ''
  let shortcutPresses = 0
  const openEvents: { files: string[]; urls: string[]; clicks: string[] } = { files: [], urls: [], clicks: [] }

  globalThis.__nitroDesktopApiFixBridge = {
    openUncontrolledToolbarWindow: () => {
      toolbarSearchEvents.length = 0
      toolbarWindow = createDesktopWindow({ title: 'Uncontrolled Toolbar', width: 420, height: 200 }, () =>
        createElement(UncontrolledToolbarFixture),
      )
      return toolbarWindow.id
    },

    rerenderUncontrolledToolbar: () => {
      rerenderToolbar?.()
      return String(rerenderToolbar !== undefined)
    },

    getToolbarSearchEvents: () => JSON.stringify(toolbarSearchEvents),

    closeUncontrolledToolbarWindow: () => {
      toolbarWindow?.destroy()
      toolbarWindow = undefined
      return 'ok'
    },

    openControlledTextWindow: () => {
      controlledText.mode = 'accept'
      controlledText.slowRenderMs = 0
      controlledText.fieldEvents = []
      controlledText.cancels = 0
      controlledTextWindow = createDesktopWindow({ title: 'Controlled Text', width: 420, height: 160 }, () =>
        createElement(ControlledTextFixture),
      )
      return 'ok'
    },

    setControlledTextMode: (mode, slowRenderMs) => {
      controlledText.mode = mode
      controlledText.slowRenderMs = slowRenderMs
      return 'ok'
    },

    getControlledText: () =>
      JSON.stringify({
        field: controlledText.field,
        toolbar: controlledText.toolbar,
        combo: controlledText.combo,
        fieldEvents: controlledText.fieldEvents,
        cancels: controlledText.cancels,
      }),

    resetControlledText: () => {
      controlledText.mode = 'accept'
      controlledText.reset?.()
      controlledText.log = []
      return String(controlledText.reset !== undefined)
    },

    getControlledTextLog: () => JSON.stringify(controlledText.log),

    setControlledField: (text) => {
      controlledText.setField?.(text)
      return String(controlledText.setField !== undefined)
    },

    setControlledWholeSearch: (whole) => {
      controlledText.setWholeSearch?.(whole)
      return String(controlledText.setWholeSearch !== undefined)
    },

    setControlledToolbar: (text, controlled) => {
      controlledText.setToolbar?.(text)
      controlledText.setToolbarControlled?.(controlled)
      return String(controlledText.setToolbar !== undefined)
    },

    rerenderControlledText: () => {
      controlledText.rerender?.()
      return String(controlledText.rerender !== undefined)
    },

    closeControlledTextWindow: () => {
      controlledTextWindow?.destroy()
      controlledTextWindow = undefined
      return 'ok'
    },

    openSourceListWindow: () => {
      sourceListWindow = createDesktopWindow({ title: 'Source List', width: 260, height: 240 }, () =>
        createElement(SourceListFixture),
      )
      return 'ok'
    },

    addSourceListItem: () => {
      addSourceListItem?.()
      return String(addSourceListItem !== undefined)
    },

    rerenderSourceList: () => {
      rerenderSourceList?.()
      return String(rerenderSourceList !== undefined)
    },

    setSourceListState: (state) => {
      setSourceListState?.(state)
      return String(setSourceListState !== undefined)
    },

    closeSourceListWindow: () => {
      sourceListWindow?.destroy()
      sourceListWindow = undefined
      return 'ok'
    },

    openChromeToolbarWindow: () => {
      chromeWindow = createDesktopWindow(
        { title: 'Chrome Host', width: 360, height: 180, titleBarStyle: 'hiddenInset' },
        () => createElement(ChromeToolbarFixture),
      )
      return 'ok'
    },

    unmountChromeToolbar: () => {
      unmountChromeToolbar?.()
      return String(unmountChromeToolbar !== undefined)
    },

    completeChromeToggles: () => {
      completeChromeToggles?.()
      return String(completeChromeToggles !== undefined)
    },

    getSidebarToggleCount: () => String(sidebarToggles),

    closeChromeToolbarWindow: () => {
      chromeWindow?.destroy()
      chromeWindow = undefined
      return 'ok'
    },

    openWindowStylesWindow: () => {
      stylesWindow = createDesktopWindow({ title: 'Window Styles', width: 320, height: 200 }, () =>
        createElement(View, { layout: { flex: 1 } }),
      )
      return 'ok'
    },

    setTitleBarStyle: (style) => {
      if (stylesWindow === undefined) return 'missing window'
      stylesWindow.titleBarStyle = style
      return stylesWindow.titleBarStyle
    },

    setVibrancy: (vibrancy) => {
      if (stylesWindow === undefined) return 'missing window'
      stylesWindow.vibrancy = vibrancy
      return stylesWindow.vibrancy
    },

    closeWindowStylesWindow: () => {
      stylesWindow?.destroy()
      stylesWindow = undefined
      return 'ok'
    },

    openSheetsToClose: () => {
      sheetResults = {}
      const panelHost = createDesktopWindow({ title: 'Sheet Host Panel', width: 480, height: 360 }, () =>
        createElement(View, { layout: { flex: 1 } }),
      )
      const alertHost = createDesktopWindow({ title: 'Sheet Host Alert', width: 480, height: 360 }, () =>
        createElement(View, { layout: { flex: 1 } }),
      )
      sheetWindows = [panelHost, alertHost]
      DesktopDialog.showOpenDialog({ parentWindow: panelHost }).then(
        (result) => {
          sheetResults.open = `canceled=${result.canceled}`
        },
        (error: unknown) => {
          sheetResults.open = `rejected: ${String(error)}`
        },
      )
      DesktopDialog.showMessageBox({ title: 'Closing', buttons: ['OK', 'Cancel'], parentWindow: alertHost }).then(
        (result) => {
          sheetResults.message = `buttonIndex=${result.buttonIndex}`
        },
        (error: unknown) => {
          sheetResults.message = `rejected: ${String(error)}`
        },
      )
      return 'ok'
    },

    closeSheetWindows: () => {
      for (const win of sheetWindows) {
        win.close()
      }
      sheetWindows = []
      return 'ok'
    },

    getSheetResults: () => JSON.stringify(sheetResults),

    checkWindowGeometry: () => {
      const win = createDesktopWindow({ title: 'Geometry', width: 320, height: 300, x: 40 }, () =>
        createElement(View, { layout: { flex: 1 } }),
      )
      const created = win.getFrame()
      const centered = createDesktopWindow({ title: 'Geometry Centered', width: 320, height: 300 }, () =>
        createElement(View, { layout: { flex: 1 } }),
      )
      const centeredY = centered.getFrame().y
      centered.destroy()
      let resized = { width: 0, height: 0 }
      const subscription = win.onResize((size) => {
        resized = size
      })
      win.setSize(400, 250)
      const afterSetSize = win.getFrame()
      win.setFrame({ x: 60, y: 120, width: 380, height: 240 })
      const afterSetFrame = win.getFrame()
      win.setMaxSize(500, 500)
      let maxSizeCleared = true
      try {
        win.setMaxSize(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)
      } catch {
        maxSizeCleared = false
      }
      subscription.remove()
      win.destroy()
      const inset = createDesktopWindow(
        { title: 'Geometry Inset', width: 420, height: 300, titleBarStyle: 'hiddenInset' },
        () => createElement(View, { layout: { flex: 1 } }),
      )
      const insetCreated = inset.getFrame()
      inset.destroy()
      return JSON.stringify({ created, centeredY, afterSetSize, afterSetFrame, resized, maxSizeCleared, insetCreated })
    },

    checkCloseListenerOrder: () => {
      const calls: string[] = []
      const win = createDesktopWindow({ title: 'Close Order', width: 200, height: 120 }, () =>
        createElement(View, { layout: { flex: 1 } }),
      )
      for (const name of ['a', 'b', 'c', 'd', 'e']) {
        win.onClose(() => {
          calls.push(name)
          if (name === 'b') win.getNativeWindow().destroy()
        })
      }
      win.close()
      return JSON.stringify(calls)
    },

    checkOpenWindowCountOnClose: () => {
      const results: Record<string, number[]> = {}
      for (const how of ['close', 'destroy'] as const) {
        const before = DesktopWindowManager.getOpenWindowCount()
        const win = createDesktopWindow({ title: 'Close Count', width: 200, height: 120 }, () =>
          createElement(View, { layout: { flex: 1 } }),
        )
        const counts = [DesktopWindowManager.getOpenWindowCount() - before]
        win.onClose(() => {
          counts.push(DesktopWindowManager.getOpenWindowCount() - before)
        })
        win[how]()
        counts.push(DesktopWindowManager.getOpenWindowCount() - before)
        results[how] = counts
      }
      return JSON.stringify(results)
    },

    checkNamedPasteboard: () => {
      const name = 'dev.nitro.selftest.scratch'
      new DesktopClipboard(name).setText('shared')
      const reader = new DesktopClipboard(name)
      const sharedText = reader.getText()
      // Releasing clears the pasteboard for every object using the name; read it with a new one.
      reader.release()
      const afterRelease = new DesktopClipboard(name).getText() ?? null
      const releaseThrows = (clipboard: DesktopClipboard): boolean => {
        try {
          clipboard.release()
          return false
        } catch {
          return true
        }
      }
      return JSON.stringify({
        sharedText,
        afterRelease,
        generalReleaseThrew: releaseThrows(new DesktopClipboard()),
        findReleaseThrew: releaseThrows(new DesktopClipboard('Apple CFPasteboard find')),
      })
    },

    openPopUpSelectionWindow: () => {
      popUpWindow = createDesktopWindow({ title: 'Pop-up Selection', width: 260, height: 140 }, () =>
        createElement(PopUpSelectionFixture),
      )
      return 'ok'
    },

    setPopUpSelection: (id) => {
      setPopUpSelection?.(id ?? undefined)
      return String(setPopUpSelection !== undefined)
    },

    closePopUpSelectionWindow: () => {
      popUpWindow?.destroy()
      popUpWindow = undefined
      return 'ok'
    },

    installAcceleratorMenu: () => {
      const errors: Record<string, string> = {}
      const attempt = (name: string, run: () => unknown) => {
        try {
          run()
        } catch (error) {
          errors[name] = String(error)
        }
      }
      attempt('unknownMenuKey', () => DesktopMenu.setApplicationMenu([{ label: 'Bad', submenu: [{ label: 'X', shortcut: 'Cmd+Foo' }] }]))
      attempt('plusGlobal', () => DesktopShortcuts.register('Cmd+Plus', () => {}))
      attempt('doublePlusGlobal', () => DesktopShortcuts.register('++', () => {}))
      attempt('f13Global', () => DesktopShortcuts.unregister(DesktopShortcuts.register('Cmd+Alt+F13', () => {})))
      DesktopMenu.setApplicationMenu([
        {
          label: 'Keys',
          submenu: [
            { label: 'Zoom In', shortcut: 'Cmd++' },
            { label: 'Refresh', shortcut: 'F5' },
            { label: 'Top', shortcut: 'Cmd+Home' },
            { label: 'Page', shortcut: 'Alt+PageUp' },
            { label: 'Forward Delete', shortcut: 'Delete' },
            { label: 'Spaced Plus', shortcut: 'Cmd + +' },
            { label: 'No Shortcut', shortcut: '' },
            { label: 'Quit Without Shortcut', role: 'quit', shortcut: '' },
          ],
        },
      ])
      return JSON.stringify(errors)
    },

    resetAcceleratorMenu: () => {
      DesktopMenu.resetApplicationMenu()
      return 'ok'
    },

    installUpdatableMenu: () => {
      DesktopMenu.setApplicationMenu([
        {
          id: 'document',
          label: 'Document',
          submenu: [
            { label: 'Copy', role: 'copy' },
            { id: 'special', label: 'Special' },
            { id: 'off', label: 'Off', enabled: false },
          ],
        },
      ])
      return 'ok'
    },

    updateMenuItem: (id, patch) => String(DesktopMenu.updateMenuItem(id, patch)),

    installShortcutMenu: () => {
      menuClicks = []
      const item = (label: string, shortcut?: string) => ({
        label: label,
        shortcut: shortcut,
        onClick: () => {
          menuClicks.push(label)
        },
      })
      DesktopMenu.setApplicationMenu([
        {
          label: 'Shortcuts',
          submenu: [
            item('direct', 'Cmd+5'),
            { label: 'Quit', role: 'quit' },
            { label: 'More', submenu: [item('nested', 'Cmd+6')] },
            // A parent with a type, and so an action, of its own.
            { ...item('parent'), type: 'normal', submenu: [item('inside', 'Cmd+7')] },
            { label: 'Off', enabled: false, submenu: [item('off', 'Cmd+8')] },
          ],
        },
      ])
      return 'ok'
    },

    getShortcutMenuClicks: () => menuClicks.join(' '),

    registerCountedShortcut: () => {
      shortcutPresses = 0
      countedShortcutId = DesktopShortcuts.register(reloadShortcut, () => {
        shortcutPresses += 1
      })
      return 'ok'
    },

    unregisterCountedShortcut: () => {
      DesktopShortcuts.unregister(countedShortcutId)
      return String(shortcutPresses)
    },

    openNonFiniteNumbersWindow: () => {
      nonFiniteWindow = createDesktopWindow({ title: 'Non-finite Numbers', width: 360, height: 200 }, () =>
        createElement(NonFiniteNumbersFixture),
      )
      let cancelBounceThrew = false
      try {
        DesktopApp.cancelBounceDock(Number.NaN)
      } catch {
        cancelBounceThrew = true
      }
      return JSON.stringify({ cancelBounceThrew })
    },

    closeNonFiniteNumbersWindow: () => {
      nonFiniteWindow?.destroy()
      nonFiniteWindow = undefined
      return 'ok'
    },

    startShellRejectionChecks: () => {
      shellResults = {}
      const missing = '/tmp/nitro-definitely-missing-shell-path'
      const cases: Record<string, () => Promise<unknown>> = {
        fileUrl: () => DesktopShell.openUrl('file:///Applications/Calculator.app'),
        noScheme: () => DesktopShell.openUrl('example.com/page'),
        missingPath: () => DesktopShell.openPath(missing),
        missingTrash: () => DesktopShell.moveToTrash(missing),
      }
      for (const [name, run] of Object.entries(cases)) {
        try {
          run().then(
            () => {
              shellResults[name] = 'resolved'
            },
            (error: unknown) => {
              shellResults[name] = `rejected: ${String(error)}`
            },
          )
        } catch (error) {
          shellResults[name] = `threw: ${String(error)}`
        }
      }
      return 'ok'
    },

    getShellRejectionResults: () => JSON.stringify(shellResults),

    listenForOpenEvents: () => {
      openEvents.files = []
      openEvents.urls = []
      openEvents.clicks = []
      openSubscriptions = [
        DesktopNotifications.onClick((event) => {
          openEvents.clicks.push(`${event.id}:${event.actionId}`)
        }),
        DesktopApp.onOpenFiles((files) => {
          openEvents.files.push(...files)
        }),
        DesktopApp.onOpenUrl((url) => {
          openEvents.urls.push(url)
        }),
      ]
      return 'ok'
    },

    getOpenEvents: () => {
      for (const subscription of openSubscriptions) {
        subscription.remove()
      }
      openSubscriptions = []
      return JSON.stringify(openEvents)
    },

    prepareReloadCleanup: () => {
      DesktopShortcuts.register(reloadShortcut, () => {})
      DesktopWindowManager.setLastWindowClosePolicy('quit')
      return JSON.stringify({ registered: DesktopShortcuts.isRegistered(reloadShortcut) })
    },

    getReloadCleanupState: () => {
      const registeredAfterReload = DesktopShortcuts.isRegistered(reloadShortcut)
      const policy = DesktopWindowManager.getLastWindowClosePolicy()
      let reRegistered = false
      try {
        DesktopShortcuts.unregister(DesktopShortcuts.register(reloadShortcut, () => {}))
        reRegistered = true
      } catch {
        reRegistered = false
      }
      return JSON.stringify({ registeredAfterReload, policy, reRegistered })
    },
  }
}
