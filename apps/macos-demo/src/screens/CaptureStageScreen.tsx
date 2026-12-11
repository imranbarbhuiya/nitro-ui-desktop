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
  type RadioOption,
  type SegmentedSegment,
  type SelectOption,
  type SourceListItem,
} from 'nitro-ui-desktop'
import { View } from 'nitro-ui-renderer'

/**
 * The screen the capture run crops the per-control images from (see `DemoAutopilot`). It only exists while
 * `NITRO_DEMO_CAPTURE_DIR` is set. Each control guide's slug has one specimen here, alone on the detail column's
 * background with at least `specimenGap` points to the next one, so a crop never shows a neighbour.
 *
 * The native side finds a specimen by its controls' accessibility label, `capture:<slug>`, and crops the union of
 * every control with that label. Nothing here is interactive: the values are fixed so the images stay the same from
 * one run to the next.
 */
const specimenGap = 44

function captureLabel(slug: string): string {
  return `capture:${slug}`
}

const viewSegments: SegmentedSegment[] = [
  { id: 'day', label: 'Day', symbolName: 'sun.max' },
  { id: 'week', label: 'Week', symbolName: 'calendar' },
  { id: 'month', label: 'Month', symbolName: 'calendar.badge.clock' },
]

const appearanceOptions: RadioOption[] = [
  { id: 'auto', label: 'Match system' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
]

const sortOptions: SelectOption[] = [
  { id: 'modified', label: 'Date Modified' },
  { id: 'created', label: 'Date Created' },
  { id: 'title', label: 'Title' },
]

const cityItems: string[] = ['San Francisco', 'New York', 'London', 'Tokyo', 'Zurich', 'Lisbon']

const folderItems: SourceListItem[] = [
  { id: 'library', label: 'Library', isSection: true },
  { id: 'inbox', parentId: 'library', label: 'Inbox', symbolName: 'tray', badge: '24' },
  { id: 'starred', parentId: 'library', label: 'Starred', symbolName: 'star', badge: '4' },
  { id: 'projects', parentId: 'library', label: 'Projects', symbolName: 'folder' },
  { id: 'launch', parentId: 'projects', label: 'Q4 Launch', symbolName: 'doc.text' },
  { id: 'review', parentId: 'projects', label: 'Design Review', symbolName: 'paintbrush' },
  { id: 'trash', parentId: 'library', label: 'Trash', symbolName: 'trash' },
]

const expandedFolders: string[] = ['projects']

/** Noon UTC, so the calendar shows the same day in every time zone the capture may run in. */
const pickerDateMs = Date.UTC(2026, 11, 14, 12, 0, 0)

export function CaptureStageScreen() {
  return (
    <View
      layout={{
        flex: 1,
        padding: specimenGap,
        gap: specimenGap,
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'flex-start',
      }}
    >
      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Button title="Cancel" accessibilityLabel={captureLabel('button')} />
        <Button title="Delete" variant="destructive" accessibilityLabel={captureLabel('button')} />
        <Button
          title="Pinned"
          symbolName="pin"
          role="toggle"
          pressed={true}
          accessibilityLabel={captureLabel('button')}
        />
        <Button title="Glass" variant="glass" symbolName="sparkles" accessibilityLabel={captureLabel('button')} />
        <Button title="Save" variant="default" accessibilityLabel={captureLabel('button')} />
      </View>

      <SegmentedControl
        segments={viewSegments}
        selectedIndex={1}
        accessibilityLabel={captureLabel('segmented-control')}
      />

      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Switch value={true} accessibilityLabel={captureLabel('switch')} />
        <Switch value={false} accessibilityLabel={captureLabel('switch')} />
      </View>

      <View layout={{ gap: 6 }}>
        <Checkbox label="Include images" checked={true} accessibilityLabel={captureLabel('checkbox')} />
        <Checkbox label="Include comments" checked={false} accessibilityLabel={captureLabel('checkbox')} />
        <Checkbox label="Select all" checked={false} mixed={true} accessibilityLabel={captureLabel('checkbox')} />
      </View>

      <RadioGroup options={appearanceOptions} selectedId="auto" accessibilityLabel={captureLabel('radio-group')} />

      <Slider
        value={64}
        min={0}
        max={100}
        tickMarks={5}
        accessibilityLabel={captureLabel('slider')}
        layout={{ width: 240 }}
      />

      <Stepper value={3} min={1} max={99} accessibilityLabel={captureLabel('stepper')} />

      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <ProgressIndicator
          value={64}
          min={0}
          max={100}
          accessibilityLabel={captureLabel('progress-indicator')}
          layout={{ width: 220 }}
        />
        <ProgressIndicator
          variant="spinner"
          value={64}
          min={0}
          max={100}
          size="small"
          accessibilityLabel={captureLabel('progress-indicator')}
        />
      </View>

      <PopUpButton options={sortOptions} selectedId="modified" accessibilityLabel={captureLabel('pop-up-button')} />

      <ComboBox
        items={cityItems}
        value="San Francisco"
        accessibilityLabel={captureLabel('combo-box')}
        layout={{ width: 200 }}
      />

      <SearchField
        value=""
        placeholder="Search notes"
        accessibilityLabel={captureLabel('search-field')}
        layout={{ width: 220 }}
      />

      <View layout={{ flexDirection: 'row', alignItems: 'flex-start', gap: 16 }}>
        <DatePicker
          timestampMs={pickerDateMs}
          mode="date"
          pickerStyle="graphical"
          accessibilityLabel={captureLabel('date-picker')}
        />
        <DatePicker
          timestampMs={pickerDateMs}
          mode="date"
          pickerStyle="field"
          accessibilityLabel={captureLabel('date-picker')}
        />
      </View>

      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <ColorWell color="#007affff" wellStyle="minimal" accessibilityLabel={captureLabel('color-well')} />
        <ColorWell color="#34c759ff" wellStyle="default" accessibilityLabel={captureLabel('color-well')} />
        <ColorWell color="#ff9500ff" wellStyle="expanded" accessibilityLabel={captureLabel('color-well')} />
      </View>

      <SourceList
        items={folderItems}
        selectedId="inbox"
        expandedIds={expandedFolders}
        accessibilityLabel={captureLabel('source-list')}
        layout={{ width: 240, height: 216 }}
      />
    </View>
  )
}
