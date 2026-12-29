import { useCallback, useLayoutEffect, useRef } from 'react'
import {
  processColor,
  registerView,
  viewPropsSetters,
  type ColorValue,
  type SharedViewProps,
} from 'nitro-ui-renderer'
import type {
  ControlSize,
  SourceListContextMenuEvent,
  SourceListItem,
  SourceListReorderEvent,
} from '../specs/DesktopControlTypes'
import type { FlatMenuItem } from '../specs/DesktopTypes'
import { NativeDesktopSourceList } from '../specs/NativeDesktopSourceList.nitro'

interface NativeDesktopSourceListHostProps extends Omit<SharedViewProps, 'children'> {
  items: SourceListItem[]
  selectedId: string | undefined
  expandedIds: string[]
  reorderable: boolean
  contextMenuItems: FlatMenuItem[]
  disabled: boolean
  controlSize: ControlSize
  tintColor: ColorValue | undefined
  tooltip: string | undefined
  accessibilityLabel: string | undefined
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    DesktopSourceList: { view: NativeDesktopSourceList; props: NativeDesktopSourceListHostProps }
  }
}

const DesktopSourceListHost = registerView(
  'DesktopSourceList',
  () => new NativeDesktopSourceList(),
  {
    ...viewPropsSetters,
    items: (view, value) => { view.items = value },
    selectedId: (view, value) => { view.selectedId = value },
    expandedIds: (view, value) => { view.expandedIds = value },
    reorderable: (view, value) => { view.reorderable = value },
    contextMenuItems: (view, value) => { view.contextMenuItems = value },
    disabled: (view, value) => { view.disabled = value },
    controlSize: (view, value) => { view.controlSize = value },
    tintColor: (view, value) => { view.tintColor = value === undefined ? undefined : processColor(value) },
    tooltip: (view, value) => { view.tooltip = value },
    accessibilityLabel: (view, value) => { view.accessibilityLabel = value },
  },
)

const emptyStrings: string[] = []
const emptyMenuItems: FlatMenuItem[] = []

export interface SourceListProps extends Omit<SharedViewProps, 'children'> {
  items: SourceListItem[]
  selectedId?: string
  expandedIds?: string[]
  reorderable?: boolean
  contextMenuItems?: FlatMenuItem[]
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onSelect?: (id: string) => void
  onToggleExpand?: (id: string, expanded: boolean) => void
  onReorder?: (event: SourceListReorderEvent) => void
  onContextMenuAction?: (event: SourceListContextMenuEvent) => void
}

/** Native desktop sidebar source list (`NSOutlineView` with `.sourceList` style on macOS). */
export function SourceList(props: SourceListProps) {
  const {
    items,
    selectedId,
    expandedIds = emptyStrings,
    reorderable = false,
    contextMenuItems = emptyMenuItems,
    disabled = false,
    size = 'regular',
    tintColor,
    tooltip,
    accessibilityLabel,
    onSelect,
    onToggleExpand,
    onReorder,
    onContextMenuAction,
    ...viewProps
  } = props

  const latestProps = useRef(props)
  useLayoutEffect(() => {
    latestProps.current = props
  })

  const attachRef = useCallback((nativeView: NativeDesktopSourceList | null) => {
    if (nativeView === null) {
      return
    }
    nativeView.setOnSelect((id) => {
      latestProps.current.onSelect?.(id)
    })
    nativeView.setOnToggleExpand((id, expanded) => {
      latestProps.current.onToggleExpand?.(id, expanded)
    })
    nativeView.setOnReorder((event) => {
      latestProps.current.onReorder?.(event)
    })
    nativeView.setOnContextMenuAction((event) => {
      latestProps.current.onContextMenuAction?.(event)
    })
    return () => {
      nativeView.setOnSelect(undefined)
      nativeView.setOnToggleExpand(undefined)
      nativeView.setOnReorder(undefined)
      nativeView.setOnContextMenuAction(undefined)
    }
  }, [])

  return (
    <DesktopSourceListHost
      {...viewProps}
      ref={attachRef}
      items={items}
      selectedId={selectedId}
      expandedIds={expandedIds}
      reorderable={reorderable}
      contextMenuItems={contextMenuItems}
      disabled={disabled}
      controlSize={size}
      tintColor={tintColor}
      tooltip={tooltip}
      accessibilityLabel={accessibilityLabel}
    />
  )
}
