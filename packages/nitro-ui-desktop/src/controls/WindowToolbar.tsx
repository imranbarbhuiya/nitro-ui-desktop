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

export interface WindowToolbarProps {
  title?: string
  subtitle?: string
  toolbarStyle?: ToolbarStyle
  displayMode?: ToolbarDisplayMode
  showsBaselineSeparator?: boolean
  items: ToolbarItemConfig[]
  onItemPress?: (itemId: string) => void
  onSegmentSelect?: (itemId: string, index: number, segmentId: string) => void
  onSearchChange?: (itemId: string, text: string) => void
  onSearchSubmit?: (itemId: string, text: string) => void
  onMenuSelect?: (itemId: string, menuItemId: string) => void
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
