import type { FlatMenuItem } from './DesktopTypes'

/** Platform-neutral native control size. Maps to `NSControl.ControlSize` on macOS. */
export type ControlSize = 'mini' | 'small' | 'regular' | 'large'

/**
 * Visual variant for a native desktop button.
 * `'glass'` uses AppKit's `NSButton.BezelStyle.glass` on macOS 26+ (falls back to `'push'` on older macOS and on Windows).
 */
export type DesktopButtonVariant =
  | 'push'
  | 'default'
  | 'destructive'
  | 'borderless'
  | 'inline'
  | 'glass'

/** Interaction role for a native desktop button. */
export type DesktopButtonRole = 'normal' | 'toggle'

/** Selection tracking behavior for a native segmented control. */
export type SegmentedTrackingMode = 'selectOne' | 'selectAny' | 'momentary'

/** One segment inside a native segmented control or toolbar segmented item. */
export type SegmentedSegment = {
  id: string
  label?: string
  /** SF Symbol name (e.g. `'sidebar.leading'`). Windows has icons for the common ones; the controls guide lists them. */
  symbolName?: string
  tooltip?: string
  disabled?: boolean
  width?: number
}

/** One radio choice inside a native radio group. */
export type RadioOption = {
  id: string
  label: string
  disabled?: boolean
}

/** Orientation for a native radio group. */
export type RadioOrientation = 'vertical' | 'horizontal'

/** One item inside a native pop-up button or toolbar menu. */
export type SelectOption = {
  id: string
  label: string
  /** SF Symbol name. Windows has icons for the common ones. */
  symbolName?: string
  disabled?: boolean
  isSeparator?: boolean
}

/** Visual style for a native progress indicator. */
export type ProgressVariant = 'bar' | 'spinner'

/** Editable components for a native date picker. */
export type DatePickerMode = 'date' | 'time' | 'dateAndTime'

/** Visual presentation for a native date picker. */
export type DatePickerStyle = 'field' | 'graphical'

/**
 * Style of a native color well.
 * `'minimal'` and `'expanded'` map to `NSColorWell.Style` on macOS 13+.
 */
export type ColorWellStyle = 'default' | 'minimal' | 'expanded'

/** One flat row or section node inside a native source list (`NSOutlineView` on macOS). */
export type SourceListItem = {
  id: string
  parentId?: string
  label: string
  /** SF Symbol name. Windows has icons for the common ones. */
  symbolName?: string
  badge?: string
  isSection?: boolean
  disabled?: boolean
  tooltip?: string
}

/** Drag-reorder event emitted by a reorderable native source list. */
export type SourceListReorderEvent = {
  itemId: string
  newParentId?: string
  newIndex: number
}

/** Context-menu action event emitted by a native source list. */
export type SourceListContextMenuEvent = {
  itemId: string
  menuItemId: string
}

/**
 * Window toolbar presentation style.
 * Maps to `NSWindow.ToolbarStyle` on macOS.
 */
export type ToolbarStyle = 'unified' | 'unifiedCompact' | 'expanded' | 'preference'

/** Window toolbar item display mode. */
export type ToolbarDisplayMode = 'iconOnly' | 'iconAndLabel' | 'labelOnly'

/**
 * Kind of item in a native window toolbar.
 * `'sidebarTrackingSeparator'` tracks the window's split view sidebar divider on macOS, and shows nothing on Windows.
 */
export type ToolbarItemKind =
  | 'button'
  | 'toggle'
  | 'segmented'
  | 'search'
  | 'menu'
  | 'sidebarToggle'
  | 'sidebarTrackingSeparator'
  | 'flexibleSpace'
  | 'space'

/** Declarative configuration for one item inside a native window toolbar. */
export type ToolbarItemConfig = {
  id: string
  kind: ToolbarItemKind
  label?: string
  tooltip?: string
  /** SF Symbol name. Windows has icons for the common ones. */
  symbolName?: string
  disabled?: boolean
  active?: boolean
  /** Tints a `'button'` or `'menu'` item's background, like a Done button. Ignored before macOS 26. */
  prominent?: boolean
  segments?: SegmentedSegment[]
  selectedSegmentIndex?: number
  placeholder?: string
  searchValue?: string
  menuItems?: SelectOption[]
  selectedMenuItemId?: string
  /** Places the item in the leading part of the toolbar, for navigation. */
  navigational?: boolean
  /** Draws the button with a border (the glass bezel on macOS). Defaults to `true` on macOS and `false` on Windows. */
  bordered?: boolean
}

export type { FlatMenuItem }
