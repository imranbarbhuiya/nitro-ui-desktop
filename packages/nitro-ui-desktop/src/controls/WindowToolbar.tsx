import { useCallback, useLayoutEffect, useRef } from 'react'
import {
  registerView,
  viewPropsSetters,
  type SharedViewProps,
} from 'nitro-ui-renderer'
import type {
  ToolbarDisplayMode,
  ToolbarItemConfig,
  ToolbarStyle,
} from '../specs/DesktopControlTypes'
import { NativeDesktopToolbar } from '../specs/NativeDesktopToolbar.nitro'

interface NativeDesktopToolbarHostProps extends Omit<SharedViewProps, 'children'> {
  title: string | undefined
  subtitle: string | undefined
  toolbarStyle: ToolbarStyle
  displayMode: ToolbarDisplayMode
  showsBaselineSeparator: boolean
  items: ToolbarItemConfig[]
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    DesktopToolbar: { view: NativeDesktopToolbar; props: NativeDesktopToolbarHostProps }
  }
}

const DesktopToolbarHost = registerView('DesktopToolbar', () => new NativeDesktopToolbar(), {
  ...viewPropsSetters,
  title: (view, value) => { view.title = value },
  subtitle: (view, value) => { view.subtitle = value },
  toolbarStyle: (view, value) => { view.toolbarStyle = value },
  displayMode: (view, value) => { view.displayMode = value },
  showsBaselineSeparator: (view, value) => { view.showsBaselineSeparator = value },
  items: (view, value) => { view.items = value },
})

/**
 * Props for `WindowToolbar`. While mounted, the toolbar sets the window's title, subtitle, toolbar
 * style and title bar separator, and restores them on unmount. It leaves the title bar style alone.
 */
export interface WindowToolbarProps {
  /** Window title. Omit to keep the window's own title. */
  title?: string
  subtitle?: string
  /** @default 'unified' */
  toolbarStyle?: ToolbarStyle
  /** @default 'iconOnly' */
  displayMode?: ToolbarDisplayMode
  /** Shows the separator between the title bar and the content (`NSWindow.titlebarSeparatorStyle`). @default true */
  showsBaselineSeparator?: boolean
  /** Items in display order. Changing an item's `id` or `kind` rebuilds the toolbar; other fields update in place. */
  items: ToolbarItemConfig[]
  /** A `'button'` or `'toggle'` item was clicked. */
  onItemPress?: (itemId: string) => void
  /** A segment was clicked. Set `selectedSegmentIndex` to accept it; otherwise the previous segment stays selected. */
  onSegmentSelect?: (itemId: string, index: number, segmentId: string) => void
  /** The text of a `'search'` item changed. With `searchValue`, set it to accept the text. */
  onSearchChange?: (itemId: string, text: string) => void
  /** Return was pressed in a `'search'` item. */
  onSearchSubmit?: (itemId: string, text: string) => void
  /** An entry of a `'menu'` item was chosen. */
  onMenuSelect?: (itemId: string, menuItemId: string) => void
  /** The `'sidebarToggle'` item was clicked. Called after the toggle-sidebar action is sent, whether or not a split view took it. */
  onSidebarToggle?: () => void
}

/**
 * Native window toolbar (`NSToolbar` on macOS).
 * Mount anywhere inside a window's React tree; attaches to the enclosing window and cleans up on unmount.
 */
export function WindowToolbar(props: WindowToolbarProps) {
  const {
    title,
    subtitle,
    toolbarStyle = 'unified',
    displayMode = 'iconOnly',
    showsBaselineSeparator = true,
    items,
  } = props

  const latestProps = useRef(props)
  useLayoutEffect(() => {
    latestProps.current = props
  })

  const attachRef = useCallback((nativeView: NativeDesktopToolbar | null) => {
    if (nativeView === null) {
      return
    }
    nativeView.setOnItemPress((itemId) => {
      latestProps.current.onItemPress?.(itemId)
    })
    nativeView.setOnSegmentSelect((itemId, index, segmentId) => {
      latestProps.current.onSegmentSelect?.(itemId, index, segmentId)
    })
    nativeView.setOnSearchChange((itemId, text) => {
      latestProps.current.onSearchChange?.(itemId, text)
    })
    nativeView.setOnSearchSubmit((itemId, text) => {
      latestProps.current.onSearchSubmit?.(itemId, text)
    })
    nativeView.setOnMenuSelect((itemId, menuItemId) => {
      latestProps.current.onMenuSelect?.(itemId, menuItemId)
    })
    nativeView.setOnSidebarToggle(() => {
      latestProps.current.onSidebarToggle?.()
    })
    return () => {
      nativeView.setOnItemPress(undefined)
      nativeView.setOnSegmentSelect(undefined)
      nativeView.setOnSearchChange(undefined)
      nativeView.setOnSearchSubmit(undefined)
      nativeView.setOnMenuSelect(undefined)
      nativeView.setOnSidebarToggle(undefined)
    }
  }, [])

  return (
    <DesktopToolbarHost
      ref={attachRef}
      title={title}
      subtitle={subtitle}
      toolbarStyle={toolbarStyle}
      displayMode={displayMode}
      showsBaselineSeparator={showsBaselineSeparator}
      items={items}
      layout={{ position: 'absolute', width: 0, height: 0 }}
    />
  )
}
