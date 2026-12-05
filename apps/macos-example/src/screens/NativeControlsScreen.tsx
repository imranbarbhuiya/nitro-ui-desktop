import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Button,
  Checkbox,
  ColorWell,
  ComboBox,
  DatePicker,
  PopUpButton,
  ProgressIndicator,
  RadioGroup,
  SearchField,
  SegmentedControl,
  Slider,
  SourceList,
  Stepper,
  Switch,
  WindowToolbar,
  type FlatMenuItem,
  type RadioOption,
  type SegmentedSegment,
  type SelectOption,
  type SourceListItem,
  type ToolbarItemConfig,
} from 'nitro-ui-desktop'
import { ScrollView, ScrollViewContent, Text, View } from 'nitro-ui-renderer'
import { useExampleTheme } from '../theme'

export interface ControlsTestSnapshot {
  rejectMode: boolean
  mounted: boolean
  toolbarMounted: boolean
  buttonPresses: number
  togglePressed: boolean
  toggleProposedCount: number
  segmentIndex: number
  segmentProposedCount: number
  switchOn: boolean
  switchProposedCount: number
  checkboxChecked: boolean
  checkboxProposedCount: number
  radioId: string
  radioProposedCount: number
  sliderValue: number
  sliderProposedCount: number
  stepperValue: number
  stepperProposedCount: number
  popupId: string
  popupProposedCount: number
  comboValue: string
  comboProposedCount: number
  searchValue: string
  searchProposedCount: number
  dateMs: number
  dateProposedCount: number
  colorRgba: number
  colorProposedCount: number
  sourceSelectedId: string
  sourceProposedCount: number
  sourceContextEvent: string
  toolbarPresses: string[]
  toolbarSegmentIndex: number
  toolbarSegmentProposedCount: number
  toolbarSearch: string
  toolbarSearchProposedCount: number
  toolbarMenuId: string
}

declare global {
  var __nitroControlsBridge:
    | {
        setRejectMode: (reject: boolean) => void
        setMounted: (mounted: boolean) => void
        setToolbarMounted: (mounted: boolean) => void
        getSnapshot: () => ControlsTestSnapshot
      }
    | undefined
}

const segments: SegmentedSegment[] = [
  { id: 'day', label: 'Day', symbolName: 'sun.max' },
  { id: 'week', label: 'Week', symbolName: 'calendar' },
  { id: 'month', label: 'Month', symbolName: 'calendar.badge.clock' },
]

const radioOptions: RadioOption[] = [
  { id: 'compact', label: 'Compact' },
  { id: 'standard', label: 'Standard' },
  { id: 'relaxed', label: 'Relaxed' },
]

const popupOptions: SelectOption[] = [
  { id: 'inbox', label: 'Inbox', symbolName: 'tray' },
  { id: 'archive', label: 'Archive', symbolName: 'archivebox' },
  { id: 'sep-1', label: '', isSeparator: true },
  { id: 'trash', label: 'Trash', symbolName: 'trash' },
]

const comboItems: string[] = ['Apple Mail', 'Calendar', 'Notes', 'Reminders']

const sourceItems: SourceListItem[] = [
  { id: 'sec-main', label: 'Mailboxes', isSection: true },
  { id: 'sl-inbox', parentId: 'sec-main', label: 'Inbox', symbolName: 'tray', badge: '12' },
  { id: 'sl-flagged', parentId: 'sec-main', label: 'Flagged', symbolName: 'flag', badge: '3' },
  { id: 'sl-projects', parentId: 'sec-main', label: 'Projects', symbolName: 'folder' },
  { id: 'sl-alpha', parentId: 'sl-projects', label: 'Alpha', symbolName: 'doc.text' },
  { id: 'sl-beta', parentId: 'sl-projects', label: 'Beta', symbolName: 'doc.text' },
]

const sourceMenuItems: FlatMenuItem[] = [
  { id: 'ctx-open', type: 'normal', label: 'Open Mailbox' },
  { id: 'ctx-mark', type: 'normal', label: 'Mark All Read' },
]

const initialDateMs = Date.UTC(2026, 4, 15, 10, 30, 0)

export function NativeControlsScreen() {
  const theme = useExampleTheme()
  const [rejectMode, setRejectMode] = useState(false)
  const rejectRef = useRef(false)
  rejectRef.current = rejectMode

  const [mounted, setMounted] = useState(true)
  const [toolbarMounted, setToolbarMounted] = useState(true)

  const [buttonPresses, setButtonPresses] = useState(0)
  const [togglePressed, setTogglePressed] = useState(false)
  const [toggleProposedCount, setToggleProposedCount] = useState(0)

  const [segmentIndex, setSegmentIndex] = useState(0)
  const [segmentProposedCount, setSegmentProposedCount] = useState(0)

  const [switchOn, setSwitchOn] = useState(false)
  const [switchProposedCount, setSwitchProposedCount] = useState(0)

  const [checkboxChecked, setCheckboxChecked] = useState(false)
  const [checkboxProposedCount, setCheckboxProposedCount] = useState(0)

  const [radioId, setRadioId] = useState('compact')
  const [radioProposedCount, setRadioProposedCount] = useState(0)

  const [sliderValue, setSliderValue] = useState(40)
  const [sliderProposedCount, setSliderProposedCount] = useState(0)

  const [stepperValue, setStepperValue] = useState(5)
  const [stepperProposedCount, setStepperProposedCount] = useState(0)

  const [popupId, setPopupId] = useState('inbox')
  const [popupProposedCount, setPopupProposedCount] = useState(0)

  const [comboValue, setComboValue] = useState('Apple Mail')
  const [comboProposedCount, setComboProposedCount] = useState(0)

  const [searchValue, setSearchValue] = useState('')
  const [searchProposedCount, setSearchProposedCount] = useState(0)

  const [dateMs, setDateMs] = useState(initialDateMs)
  const [dateProposedCount, setDateProposedCount] = useState(0)

  const [colorRgba, setColorRgba] = useState(0x007affff)
  const [colorProposedCount, setColorProposedCount] = useState(0)

  const [sourceSelectedId, setSourceSelectedId] = useState('sl-inbox')
  const [sourceProposedCount, setSourceProposedCount] = useState(0)
  const [expandedIds, setExpandedIds] = useState<string[]>(['sl-projects'])
  const [sourceContextEvent, setSourceContextEvent] = useState('')

  const [toolbarPresses, setToolbarPresses] = useState<string[]>([])
  const [toolbarSegmentIndex, setToolbarSegmentIndex] = useState(0)
  const [toolbarSegmentProposedCount, setToolbarSegmentProposedCount] = useState(0)
  const [toolbarSearch, setToolbarSearch] = useState('')
  const [toolbarSearchProposedCount, setToolbarSearchProposedCount] = useState(0)
  const [toolbarMenuId, setToolbarMenuId] = useState('inbox')

  const snapshotRef = useRef<ControlsTestSnapshot>({
    rejectMode: false,
    mounted: true,
    toolbarMounted: true,
    buttonPresses: 0,
    togglePressed: false,
    toggleProposedCount: 0,
    segmentIndex: 0,
    segmentProposedCount: 0,
    switchOn: false,
    switchProposedCount: 0,
    checkboxChecked: false,
    checkboxProposedCount: 0,
    radioId: 'compact',
    radioProposedCount: 0,
    sliderValue: 40,
    sliderProposedCount: 0,
    stepperValue: 5,
    stepperProposedCount: 0,
    popupId: 'inbox',
    popupProposedCount: 0,
    comboValue: 'Apple Mail',
    comboProposedCount: 0,
    searchValue: '',
    searchProposedCount: 0,
    dateMs: initialDateMs,
    dateProposedCount: 0,
    colorRgba: 0x007affff,
    colorProposedCount: 0,
    sourceSelectedId: 'sl-inbox',
    sourceProposedCount: 0,
    sourceContextEvent: '',
    toolbarPresses: [],
    toolbarSegmentIndex: 0,
    toolbarSegmentProposedCount: 0,
    toolbarSearch: '',
    toolbarSearchProposedCount: 0,
    toolbarMenuId: 'inbox',
  })

  snapshotRef.current = {
    rejectMode: rejectMode,
    mounted: mounted,
    toolbarMounted: toolbarMounted,
    buttonPresses: buttonPresses,
    togglePressed: togglePressed,
    toggleProposedCount: toggleProposedCount,
    segmentIndex: segmentIndex,
    segmentProposedCount: segmentProposedCount,
    switchOn: switchOn,
    switchProposedCount: switchProposedCount,
    checkboxChecked: checkboxChecked,
    checkboxProposedCount: checkboxProposedCount,
    radioId: radioId,
    radioProposedCount: radioProposedCount,
    sliderValue: sliderValue,
    sliderProposedCount: sliderProposedCount,
    stepperValue: stepperValue,
    stepperProposedCount: stepperProposedCount,
    popupId: popupId,
    popupProposedCount: popupProposedCount,
    comboValue: comboValue,
    comboProposedCount: comboProposedCount,
    searchValue: searchValue,
    searchProposedCount: searchProposedCount,
    dateMs: dateMs,
    dateProposedCount: dateProposedCount,
    colorRgba: colorRgba,
    colorProposedCount: colorProposedCount,
    sourceSelectedId: sourceSelectedId,
    sourceProposedCount: sourceProposedCount,
    sourceContextEvent: sourceContextEvent,
    toolbarPresses: toolbarPresses,
    toolbarSegmentIndex: toolbarSegmentIndex,
    toolbarSegmentProposedCount: toolbarSegmentProposedCount,
    toolbarSearch: toolbarSearch,
    toolbarSearchProposedCount: toolbarSearchProposedCount,
    toolbarMenuId: toolbarMenuId,
  }

  useEffect(() => {
    globalThis.__nitroControlsBridge = {
      setRejectMode: (reject) => {
        rejectRef.current = reject
        setRejectMode(reject)
      },
      setMounted: (nextMounted) => {
        setMounted(nextMounted)
      },
      setToolbarMounted: (nextMounted) => {
        setToolbarMounted(nextMounted)
      },
      getSnapshot: () => snapshotRef.current,
    }
    return () => {
      globalThis.__nitroControlsBridge = undefined
    }
  }, [])

  const toolbarItems = useMemo<ToolbarItemConfig[]>(
    () => [
      { id: 'tb-sidebar', kind: 'sidebarToggle', label: 'Sidebar', symbolName: 'sidebar.leading' },
      { id: 'tb-compose', kind: 'button', label: 'Compose', symbolName: 'square.and.pencil', tooltip: 'Compose' },
      {
        id: 'tb-mode',
        kind: 'segmented',
        label: 'View',
        segments: [
          { id: 'list', label: 'List' },
          { id: 'grid', label: 'Grid' },
        ],
        selectedSegmentIndex: toolbarSegmentIndex,
      },
      {
        id: 'tb-folder',
        kind: 'menu',
        label: 'Folder',
        symbolName: 'folder',
        menuItems: popupOptions,
        selectedMenuItemId: toolbarMenuId,
      },
      { id: 'tb-space', kind: 'flexibleSpace' },
      {
        id: 'tb-search',
        kind: 'search',
        label: 'Search',
        placeholder: 'Filter controls',
        searchValue: toolbarSearch,
      },
    ],
    [toolbarSegmentIndex, toolbarMenuId, toolbarSearch],
  )

  return (
    <View layout={{ flex: 1 }}>
      {mounted && toolbarMounted ? (
        <WindowToolbar
          title="Controls Test"
          subtitle="Native AppKit"
          toolbarStyle="unified"
          displayMode="iconOnly"
          items={toolbarItems}
          onItemPress={(id) => {
            setToolbarPresses((prev) => [...prev, id])
          }}
          onSegmentSelect={(_itemId, index) => {
            setToolbarSegmentProposedCount((c) => c + 1)
            if (!rejectRef.current) {
              setToolbarSegmentIndex(index)
            }
          }}
          onSearchChange={(_itemId, text) => {
            setToolbarSearchProposedCount((c) => c + 1)
            if (!rejectRef.current) {
              setToolbarSearch(text)
            }
          }}
          onMenuSelect={(_itemId, menuItemId) => {
            setToolbarMenuId(menuItemId)
          }}
        />
      ) : null}

      {mounted ? (
        <ScrollView layout={{ flex: 1 }}>
          <ScrollViewContent layout={{ padding: 14, gap: 12 }}>
            <Text fontSize={14} fontWeight="bold" color={theme.textStrong}>
              {`ControlsScreen reject=${rejectMode} presses=${buttonPresses} toggle=${togglePressed}`}
            </Text>

            <View layout={{ flexDirection: 'row', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <Button
                title="Push Action"
                variant="push"
                tooltip="Push button"
                onPress={() => {
                  setButtonPresses((c) => c + 1)
                }}
              />
              <Button title="Primary" variant="default" />
              <Button title="Delete" variant="destructive" />
              <Button title="Glass" variant="glass" symbolName="sparkles" />
              <Button symbolName="plus" accessibilityLabel="Add Item" variant="push" />
              <Button
                title="Toggle Pin"
                variant="push"
                role="toggle"
                pressed={togglePressed}
                onPressedChange={(next) => {
                  setToggleProposedCount((c) => c + 1)
                  if (!rejectRef.current) {
                    setTogglePressed(next)
                  }
                }}
              />
            </View>

            <View layout={{ flexDirection: 'row', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
              <SegmentedControl
                segments={segments}
                selectedIndex={segmentIndex}
                onSelect={(index) => {
                  setSegmentProposedCount((c) => c + 1)
                  if (!rejectRef.current) {
                    setSegmentIndex(index)
                  }
                }}
              />
              <Switch
                value={switchOn}
                tooltip="Native switch"
                onValueChange={(next) => {
                  setSwitchProposedCount((c) => c + 1)
                  if (!rejectRef.current) {
                    setSwitchOn(next)
                  }
                }}
              />
              <Checkbox
                label="Enable notifications"
                checked={checkboxChecked}
                onChange={(next) => {
                  setCheckboxProposedCount((c) => c + 1)
                  if (!rejectRef.current) {
                    setCheckboxChecked(next)
                  }
                }}
              />
            </View>

            <View layout={{ flexDirection: 'row', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
              <RadioGroup
                options={radioOptions}
                selectedId={radioId}
                orientation="horizontal"
                onSelect={(id) => {
                  setRadioProposedCount((c) => c + 1)
                  if (!rejectRef.current) {
                    setRadioId(id)
                  }
                }}
              />
              <Slider
                value={sliderValue}
                min={0}
                max={100}
                tickMarks={5}
                onValueChange={(next) => {
                  setSliderProposedCount((c) => c + 1)
                  if (!rejectRef.current) {
                    setSliderValue(next)
                  }
                }}
                layout={{ width: 160 }}
              />
              <Stepper
                value={stepperValue}
                min={0}
                max={20}
                step={1}
                onValueChange={(next) => {
                  setStepperProposedCount((c) => c + 1)
                  if (!rejectRef.current) {
                    setStepperValue(next)
                  }
                }}
              />
            </View>

            <View layout={{ flexDirection: 'row', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
              <PopUpButton
                options={popupOptions}
                selectedId={popupId}
                onSelect={(id) => {
                  setPopupProposedCount((c) => c + 1)
                  if (!rejectRef.current) {
                    setPopupId(id)
                  }
                }}
              />
              <ComboBox
                items={comboItems}
                value={comboValue}
                placeholder="Pick app"
                onValueChange={(next) => {
                  setComboProposedCount((c) => c + 1)
                  if (!rejectRef.current) {
                    setComboValue(next)
                  }
                }}
                layout={{ width: 160 }}
              />
              <SearchField
                value={searchValue}
                placeholder="Search items"
                onValueChange={(next) => {
                  setSearchProposedCount((c) => c + 1)
                  if (!rejectRef.current) {
                    setSearchValue(next)
                  }
                }}
                layout={{ width: 180 }}
              />
            </View>

            <View layout={{ flexDirection: 'row', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
              <ProgressIndicator variant="bar" value={65} min={0} max={100} layout={{ width: 140 }} />
              <ProgressIndicator variant="spinner" indeterminate={true} size="small" />
              <DatePicker
                timestampMs={dateMs}
                mode="date"
                pickerStyle="field"
                onValueChange={(nextMs) => {
                  setDateProposedCount((c) => c + 1)
                  if (!rejectRef.current) {
                    setDateMs(nextMs)
                  }
                }}
              />
              <ColorWell
                color={colorRgba}
                wellStyle="minimal"
                onColorChange={(rgba) => {
                  setColorProposedCount((c) => c + 1)
                  if (!rejectRef.current) {
                    setColorRgba(rgba)
                  }
                }}
              />
            </View>

            <View layout={{ height: 180, width: 260, borderWidth: 1 }} style={{ borderColor: theme.border }}>
              <SourceList
                items={sourceItems}
                selectedId={sourceSelectedId}
                expandedIds={expandedIds}
                reorderable={true}
                contextMenuItems={sourceMenuItems}
                onSelect={(id) => {
                  setSourceProposedCount((c) => c + 1)
                  if (!rejectRef.current) {
                    setSourceSelectedId(id)
                  }
                }}
                onToggleExpand={(id, expanded) => {
                  setExpandedIds((prev) => {
                    if (expanded) {
                      return prev.includes(id) ? prev : [...prev, id]
                    }
                    return prev.filter((item) => item !== id)
                  })
                }}
                onContextMenuAction={(event) => {
                  setSourceContextEvent(`${event.itemId}:${event.menuItemId}`)
                }}
                layout={{ flex: 1 }}
              />
            </View>
          </ScrollViewContent>
        </ScrollView>
      ) : (
        <View layout={{ flex: 1, padding: 16 }}>
          <Text fontSize={14} color={theme.text}>
            ControlsUnmounted
          </Text>
        </View>
      )}
    </View>
  )
}
