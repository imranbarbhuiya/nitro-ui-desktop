import { createElement, useEffect, useState } from 'react'
import {
  createDesktopWindow,
  DesktopApp,
  DesktopShortcuts,
  DesktopWindowManager,
  SegmentedControl,
  Slider,
  WindowToolbar,
  type DesktopSubscription,
  type DesktopWindow,
  type ToolbarItemConfig,
} from 'nitro-ui-desktop'
import { View } from 'nitro-ui-renderer'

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

export interface DesktopApiFixBridge {
  openUncontrolledToolbarWindow: () => string
  rerenderUncontrolledToolbar: () => string
  getToolbarSearchEvents: () => string
  closeUncontrolledToolbarWindow: () => string
  openNonFiniteNumbersWindow: () => string
  closeNonFiniteNumbersWindow: () => string
  listenForOpenEvents: () => string
  getOpenEvents: () => string
  prepareReloadCleanup: () => string
  getReloadCleanupState: () => string
}

declare global {
  var __nitroDesktopApiFixBridge: DesktopApiFixBridge | undefined
}

export function installDesktopApiFixBridge(): void {
  let toolbarWindow: DesktopWindow | undefined
  let nonFiniteWindow: DesktopWindow | undefined
  let openSubscriptions: DesktopSubscription[] = []
  const openEvents: { files: string[]; urls: string[] } = { files: [], urls: [] }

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

    listenForOpenEvents: () => {
      openEvents.files = []
      openEvents.urls = []
      openSubscriptions = [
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
