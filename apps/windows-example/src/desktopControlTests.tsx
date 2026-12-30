import { Activity, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import {
  Button, Checkbox, ColorWell, ComboBox, createDesktopWindow, DatePicker, PopUpButton, ProgressIndicator, RadioGroup, SearchField,
  SegmentedControl, Slider, SourceList, Stepper, Switch, WindowToolbar,
  type DesktopWindow, type SelectOption, type SourceListItem, type ToolbarItemConfig,
} from 'nitro-ui-desktop'
import { createSplitNavigator, NavigationContainer } from 'nitro-ui-navigation'
import { renderRoot, ScrollView, ScrollViewContent, Text, useRootContext, View, ViewController } from 'nitro-ui-renderer'
import { probeState } from './probeState'
import { useExampleTheme } from './theme'

const state = probeState.desktopControls
let child: DesktopWindow | undefined
let changeSettings: ((change: Partial<Settings>) => void) | undefined

interface Settings {
  /** Takes no change: every control must go back to its value. */
  rejects: boolean
  disabled: boolean
  toolbar: boolean
}

const initial = {
  presses: 0, toggle: false, on: false, checked: false, radio: 'compact', slider: 40, stepper: 5, segment: 0, segments: [0], popUp: 'inbox', pullDown: '',
  combo: 'Notes', comboSent: '', search: '', searchSent: '', date: new Date(2026, 4, 15, 10, 30).getTime(), graphical: new Date(2026, 4, 15, 10, 30).getTime(),
  color: 0x0a84ffff, source: 'inbox', expanded: ['projects'], reorder: '', context: '', toolbarPresses: '', toolbarActive: false, toolbarSegment: 0, toolbarMenu: 'date',
  toolbarSearch: '', sidebar: 0,
}
type Values = typeof initial

const folders: SelectOption[] = [
  { id: 'inbox', label: 'Inbox', symbolName: 'tray' },
  { id: 'archive', label: 'Archive', symbolName: 'archivebox' },
  { id: 'line', label: '', isSeparator: true },
  { id: 'trash', label: 'Trash', symbolName: 'trash' },
  { id: 'locked', label: 'Locked', disabled: true },
]
const longFolder: SelectOption = { id: 'long', label: 'A folder with a long name' }
const days = [{ id: 'day', label: 'Day' }, { id: 'week', label: 'Week', symbolName: 'calendar' }, { id: 'month', label: 'Month' }]
const sources: SourceListItem[] = [
  { id: 'mail', label: 'Mailboxes', isSection: true },
  { id: 'inbox', parentId: 'mail', label: 'Inbox', symbolName: 'tray', badge: '12' },
  { id: 'flagged', parentId: 'mail', label: 'Flagged', symbolName: 'flag' },
  { id: 'projects', parentId: 'mail', label: 'Projects', symbolName: 'folder' },
  { id: 'alpha', parentId: 'projects', label: 'Alpha', symbolName: 'doc.text' },
  { id: 'beta', parentId: 'projects', label: 'Beta', symbolName: 'doc.text' },
  { id: 'offline', parentId: 'mail', label: 'Offline', symbolName: 'wifi.slash', disabled: true },
]

function Scene() {
  const theme = useExampleTheme()
  const [settings, setSettings] = useState<Settings>({ rejects: false, disabled: false, toolbar: true })
  const [values, setValues] = useState<Values>(initial)
  const { disabled } = settings
  const set = <Key extends keyof Values>(key: Key) => (value: Values[Key]) => {
    state.log += `${key}=${JSON.stringify(value)}|`
    if (!settings.rejects) setValues((current) => ({ ...current, [key]: value }))
  }
  useEffect(() => {
    changeSettings = (change) => setSettings((current) => ({ ...current, ...change }))
    return () => { changeSettings = undefined }
  }, [])
  useEffect(() => {
    state.values = JSON.stringify(values)
    state.settings = JSON.stringify(settings)
  }, [values, settings])

  const toolbar: ToolbarItemConfig[] = [
    { id: 'sidebar', kind: 'sidebarToggle' },
    { id: 'compose', kind: 'button', label: 'Compose', symbolName: 'square.and.pencil' },
    { id: 'pin', kind: 'toggle', label: 'Pin', symbolName: 'pin', active: values.toolbarActive },
    { id: 'view', kind: 'segmented', label: 'View', segments: [{ id: 'list', label: 'List' }, { id: 'grid', label: 'Grid' }], selectedSegmentIndex: values.toolbarSegment },
    { id: 'sort', kind: 'menu', label: 'Sort', menuItems: [{ id: 'date', label: 'Date' }, { id: 'name', label: 'Name' }], selectedMenuItemId: values.toolbarMenu },
    { id: 'space', kind: 'flexibleSpace' },
    { id: 'find', kind: 'search', label: 'Find', placeholder: 'Find a control', searchValue: values.toolbarSearch },
    { id: 'done', kind: 'button', label: 'Done', prominent: true },
  ]
  const row = { flexDirection: 'row', gap: 12, alignItems: 'center', flexWrap: 'wrap' } as const
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'row' }}>
      {settings.toolbar ? (
        <WindowToolbar
          title="Nitro controls toolbar"
          subtitle="Every control"
          items={toolbar.map((item) => ({ ...item, disabled }))}
          onItemPress={(id) => (id === 'pin' ? set('toolbarActive')(!values.toolbarActive) : set('toolbarPresses')(values.toolbarPresses + id))}
          onSegmentSelect={(_id, index) => set('toolbarSegment')(index)}
          onMenuSelect={(_id, item) => set('toolbarMenu')(item)}
          onSearchChange={(_id, text) => set('toolbarSearch')(text)}
          onSidebarToggle={() => set('sidebar')(values.sidebar + 1)}
        />
      ) : null}
      <SourceList
        items={sources} selectedId={values.source} expandedIds={values.expanded} reorderable disabled={disabled} accessibilityLabel="Test sources"
        contextMenuItems={[{ id: 'open', type: 'normal', label: 'Open' }]}
        onSelect={set('source')}
        onToggleExpand={(id, open) => set('expanded')(open ? [...values.expanded, id] : values.expanded.filter((other) => other !== id))}
        onContextMenuAction={(event) => set('context')(`${event.itemId}>${event.menuItemId}`)}
        onReorder={(event) => set('reorder')(`${event.itemId}>${event.newParentId}@${event.newIndex}`)}
        layout={{ width: 220 }}
      />
      <View layout={{ flex: 1, padding: 16, gap: 14 }}>
        <Text fontSize={15} fontWeight="semibold" color={theme.textStrong}>Native controls</Text>
        <View layout={row}>
          <Button title="Test push" disabled={disabled} onPress={() => set('presses')(values.presses + 1)} />
          <Button title="Default" variant="default" disabled={disabled} />
          <Button title="Delete" variant="destructive" disabled={disabled} />
          <Button title="Borderless" variant="borderless" disabled={disabled} />
          <Button symbolName="plus" accessibilityLabel="Add" disabled={disabled} />
          <Button title="Test toggle" role="toggle" symbolName="pin" pressed={values.toggle} disabled={disabled} onPressedChange={set('toggle')} />
        </View>
        <View layout={row}>
          <Switch value={values.on} accessibilityLabel="Test switch" disabled={disabled} onValueChange={set('on')} />
          <Checkbox label="Test checkbox" checked={values.checked} disabled={disabled} onChange={set('checked')} />
          <RadioGroup
            options={[{ id: 'compact', label: 'Compact' }, { id: 'standard', label: 'Standard' }, { id: 'relaxed', label: 'Relaxed' }]}
            selectedId={values.radio} orientation="horizontal" disabled={disabled} onSelect={set('radio')}
          />
        </View>
        <View layout={row}>
          <Slider value={values.slider} min={0} max={100} tickMarks={5} accessibilityLabel="Test slider" disabled={disabled} onValueChange={set('slider')} layout={{ width: 180 }} />
          <Stepper value={values.stepper} min={0} max={7} step={1} accessibilityLabel="Test stepper" disabled={disabled} onValueChange={set('stepper')} />
          <ProgressIndicator variant="bar" value={65} min={0} max={100} layout={{ width: 120 }} />
          <ProgressIndicator variant="spinner" indeterminate size="small" />
        </View>
        <View layout={row}>
          <SegmentedControl segments={days} selectedIndex={values.segment} accessibilityLabel="Test one" disabled={disabled} onSelect={set('segment')} />
          <SegmentedControl
            segments={[{ id: 'bold', label: 'Bold' }, { id: 'italic', label: 'Italic' }]} trackingMode="selectAny" selectedIndices={values.segments}
            accessibilityLabel="Test any" disabled={disabled} onSelectedIndicesChange={set('segments')}
          />
        </View>
        <View layout={row}>
          <PopUpButton options={folders} selectedId={values.popUp} accessibilityLabel="Test pop-up" disabled={disabled} onSelect={set('popUp')} />
          <PopUpButton options={folders} placeholder="Test pull-down" pullsDown disabled={disabled} onSelect={set('pullDown')} />
          <ComboBox
            items={['Calendar', 'Notes', 'Reminders']} value={values.combo} accessibilityLabel="Test combo" disabled={disabled}
            onValueChange={set('combo')} onSubmit={set('comboSent')} layout={{ width: 160 }}
          />
          <SearchField
            value={values.search} placeholder="Search items" accessibilityLabel="Test search" disabled={disabled}
            onValueChange={set('search')} onSubmit={set('searchSent')} layout={{ width: 180 }}
          />
        </View>
        <View layout={row}>
          <DatePicker timestampMs={values.date} mode="dateAndTime" accessibilityLabel="Test date" disabled={disabled} onValueChange={set('date')} />
          <ColorWell color={values.color} accessibilityLabel="Test color" disabled={disabled} onColorChange={set('color')} />
          <ColorWell color={values.color} wellStyle="expanded" accessibilityLabel="Test wide color" disabled={disabled} />
        </View>
        <DatePicker
          timestampMs={values.graphical} minTimestampMs={new Date(2026, 4, 3).getTime()} pickerStyle="graphical" accessibilityLabel="Test calendar" disabled={disabled}
          onValueChange={set('graphical')} layout={{ alignSelf: 'flex-start' }}
        />
      </View>
    </View>
  )
}

interface EdgeSettings {
  /** Which toolbar the window shows: none for 0. */
  toolbar: number
  /** The last day the date pickers allow. */
  lastDay: number | undefined
  idle: boolean
  disabled: boolean
  /** Whether the source list's row is a section. */
  section: boolean
}

let edges: DesktopWindow | undefined
let changeEdges: ((change: Partial<EdgeSettings>) => void) | undefined
const evening = new Date(2026, 4, 15, 18, 45).getTime()

/** A value for "Tag combo" and "Tag search". In a store, because React renders its change before the action returns, and that of a state later. */
let tagText = ''
let tagTextChanged: (() => void) | undefined
function subscribeToTagText(changed: () => void) {
  tagTextChanged = changed
  return () => { tagTextChanged = undefined }
}

/** Props and input that the first window leaves out. */
function EdgeScene() {
  const theme = useExampleTheme()
  const [settings, setSettings] = useState<EdgeSettings>({ toolbar: 1, lastDay: undefined, idle: true, disabled: false, section: true })
  const [values, setValues] = useState({ free: '', plain: '', tag: '', query: '', find: 'AB', once: '', ticks: 5, held: 50, single: 5, date: evening, calendar: evening, folder: 'archive' })
  const set = <Key extends keyof typeof values>(key: Key) => (value: (typeof values)[Key]) => {
    state.log += `${key}=${JSON.stringify(value)}|`
    setValues((current) => ({ ...current, [key]: value }))
  }
  useEffect(() => {
    changeEdges = (change) => setSettings((current) => ({ ...current, ...change }))
    return () => { changeEdges = undefined }
  }, [])
  useEffect(() => { state.settings = JSON.stringify(settings) }, [settings])
  const text = useSyncExternalStore(subscribeToTagText, () => tagText)
  useLayoutEffect(() => {
    if (text !== '') setValues((current) => ({ ...current, tag: text, query: text }))
  }, [text])
  const press = (name: string) => () => { state.log += `pressed=${name}|` }
  const items = ['Calendar', 'Notes', 'Reminders']
  const search: ToolbarItemConfig = { id: 'find', kind: 'search', label: 'Edge find', searchValue: values.find }
  const upper = (text: string) => (text.includes(',') ? '' : text.toUpperCase())
  const tagged = (text: string) => { state.log += `tagged=${text}|` }
  const row = { flexDirection: 'row', gap: 12, alignItems: 'center' } as const
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1 }}>
      {settings.toolbar === 1 ? (
        <WindowToolbar
          key="first" title="Nitro first toolbar" items={values.find === '' ? [search] : [search, { id: 'found', kind: 'button', label: 'Found' }]}
          onSearchChange={(_id, text) => set('find')(upper(text))} onSearchSubmit={(_id, text) => tagged(text)}
        />
      ) : null}
      {settings.toolbar >= 2 ? (
        <WindowToolbar
          key="second" title="Nitro second toolbar"
          items={settings.toolbar === 2 ? [search] : [search, ...['one', 'two', 'three'].map((id) => ({ id, kind: 'button', label: `Toolbar button ${id}` }) as const)]}
        />
      ) : null}
      <View layout={{ flex: 1, padding: 16, gap: 14 }}>
        <View layout={row}>
          <ComboBox items={items} value={values.free} accessibilityLabel="Free combo" onValueChange={set('free')} onSubmit={(text) => { state.log += `sent=${text}|` }} layout={{ width: 160 }} />
          <ComboBox
            items={items.filter((item) => item.toLowerCase().includes(values.plain.toLowerCase()))} value={values.plain} completes={false} disabled={settings.disabled}
            accessibilityLabel="Plain combo" onValueChange={set('plain')} layout={{ width: 160 }}
          />
          <ComboBox
            items={['AB', 'CD']} value={values.tag} accessibilityLabel="Tag combo" layout={{ width: 120 }}
            onValueChange={(text) => { if (!text.startsWith('!')) set('tag')(upper(text)) }}
            onSubmit={tagged}
          />
          {values.once === '' ? <ComboBox items={['One', 'Two']} value="" accessibilityLabel="Once combo" onValueChange={set('once')} onSubmit={tagged} layout={{ width: 80 }} /> : null}
          <Activity mode="hidden"><Button title="Hidden default" variant="default" onPress={press('hidden')} /></Activity>
          <Button title="Edge button" role="toggle" variant="default" onPressedChange={press('edge')} />
        </View>
        <View layout={row}>
          <Slider value={values.ticks} min={5} max={45} tickMarks={5} allowsTickMarkValuesOnly accessibilityLabel="Tick slider" onValueChange={set('ticks')} layout={{ width: 200 }} />
          <Slider value={values.held} min={0} max={100} continuous={false} accessibilityLabel="Held slider" onValueChange={set('held')} layout={{ width: 200 }} />
          <Stepper value={values.single} min={0} max={100} step={1} autorepeat={false} accessibilityLabel="Single stepper" onValueChange={set('single')} />
          <SearchField
            value={values.query} accessibilityLabel="Tag search" layout={{ width: 120 }}
            onValueChange={(text) => set('query')(upper(text))} onSubmit={tagged}
          />
        </View>
        <View layout={row}>
          <Button title="Borderless toggle" role="toggle" variant="borderless" />
          <Button title="Borderless on" role="toggle" variant="borderless" pressed />
          <Button title="Destructive on" role="toggle" variant="destructive" pressed />
          <Button title="Tinted" tintColor={0x34c759ff} />
          <Button title="Tinted delete" variant="destructive" tintColor={0xaf52deff} />
        </View>
        <View layout={row}>
          <SearchField
            value="" sendsWholeSearchString accessibilityLabel="Idle search" isUserInteractionEnabled={!settings.idle} layout={{ width: 160 }}
            onValueChange={(text) => { state.log += `search=${text}|` }} onCancel={() => { state.log += 'cancelled|' }}
          />
          <RadioGroup options={[{ id: 'one', label: 'Idle radio' }]} selectedId="one" isUserInteractionEnabled={!settings.idle} />
          <DatePicker timestampMs={values.date} maxTimestampMs={settings.lastDay} mode="time" accessibilityLabel="Edge time" onValueChange={set('date')} />
          <DatePicker timestampMs={values.date} maxTimestampMs={settings.lastDay} accessibilityLabel="Edge date" onValueChange={set('date')} />
        </View>
        <ScrollView layout={{ height: 34 }}>
          <ScrollViewContent layout={row}>
            <PopUpButton options={folders} selectedId={values.folder} accessibilityLabel="Scrolled pop-up" onSelect={set('folder')} />
            <PopUpButton options={[{ id: 'none', label: 'No badge' }, { id: 'one', label: 'One' }]} selectedId="none" accessibilityLabel="Scrolled plain pop-up" />
            <PopUpButton options={[longFolder]} selectedId="long" accessibilityLabel="Narrow pop-up" layout={{ width: 110 }} />
            <PopUpButton options={[{ ...longFolder, symbolName: 'tray' }]} selectedId="long" accessibilityLabel="Narrow icon pop-up" layout={{ width: 110 }} />
          </ScrollViewContent>
        </ScrollView>
        <View layout={{ ...row, alignItems: 'flex-start' }}>
          <DatePicker
            timestampMs={values.calendar} maxTimestampMs={settings.lastDay} pickerStyle="graphical" accessibilityLabel="Edge calendar" onValueChange={set('calendar')}
          />
          <SourceList items={[{ id: 'row', label: 'Edge row', isSection: settings.section }]} accessibilityLabel="Edge sources" layout={{ width: 140, height: 80 }} />
        </View>
      </View>
    </View>
  )
}

const Split = createSplitNavigator<{ Folders: undefined }>()
let split: DesktopWindow | undefined
let splitController: ViewController | undefined

/** A split view that the toolbar's sidebar button hides and shows, in a window without a title bar of its own. */
function SplitScene() {
  const controller = useRootContext()
  useEffect(() => {
    splitController = controller
    return () => { splitController = undefined }
  }, [controller])
  return (
    <View layout={{ flex: 1 }}>
      <WindowToolbar
        title="Nitro split controls"
        items={[{ id: 'sidebar', kind: 'sidebarToggle' }, { id: 'compose', kind: 'button', label: 'Compose' }]}
        onItemPress={(id) => { state.log += `split=${id}|` }}
        onSidebarToggle={() => { state.log += 'split=sidebar|' }}
      />
      <NavigationContainer>
        <Split.Navigator placeholder={<SplitText text="No folder" />}>
          <Split.Screen name="Folders" component={Folders} options={{ title: 'Folders' }} />
        </Split.Navigator>
      </NavigationContainer>
    </View>
  )
}

function Folders() {
  return <SplitText text="Folder list" button="Under the sheet" />
}

function SplitText({ text, button, sheet = false }: { text: string; button?: string; sheet?: boolean }) {
  const theme = useExampleTheme()
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, padding: 20 }}>
      <Text color={theme.textStrong}>{text}</Text>
      {sheet ? <ComboBox items={['Notes']} value="Kept" accessibilityLabel="Sheet combo" /> : null}
      {button ? <Button title={button} variant="default" onPress={() => { state.log += `pressed=${button}|` }} /> : null}
    </View>
  )
}

function change(settings: Partial<Settings>) {
  if (!changeSettings) throw new Error('missing controls scene')
  changeSettings(settings)
}

function edge(settings: Partial<EdgeSettings>) {
  if (!changeEdges) throw new Error('missing control edges scene')
  changeEdges(settings)
}

export const desktopControlActions = {
  desktopControlsOpen() {
    state.log = state.values = state.settings = ''
    child = createDesktopWindow({ title: 'Nitro controls test', width: 980, height: 860 }, () => <Scene />)
  },
  desktopControlsReject() { change({ rejects: true }) },
  desktopControlsDisable() { change({ disabled: true }) },
  desktopControlsRemoveToolbar() { change({ toolbar: false }) },
  desktopControlsSplit() {
    split = createDesktopWindow({ title: 'Nitro split controls', width: 900, height: 500, titleBarStyle: 'hiddenInset' }, () => <SplitScene />)
  },
  desktopControlsSheet() {
    if (!splitController) throw new Error('missing split scene')
    const sheet = new ViewController()
    renderRoot(<SplitText text="A sheet" sheet button="In the sheet" />, sheet)
    splitController.present(sheet, false, () => {})
  },
  desktopControlsEdges() {
    state.log = state.settings = tagText = ''
    edges = createDesktopWindow({ title: 'Nitro control edges', width: 760, height: 808 }, () => <EdgeScene />)
  },
  desktopControlsEdgeToolbar(toolbar = 0) { edge({ toolbar }) },
  desktopControlsLastDay(day = 0) { edge({ lastDay: day === 0 ? undefined : new Date(2026, 4, day, 12).getTime() }) },
  desktopControlsEdgeDisable(disabled = 1) { edge({ disabled: disabled === 1 }) },
  desktopControlsEdgeSection(section = 1) { edge({ section: section === 1 }) },
  desktopControlsEdgeTagText(text = 0) {
    tagText = String(text)
    tagTextChanged?.()
  },
  desktopControlsIdle(idle = 1) { edge({ idle: idle === 1 }) },
  desktopControlsClose() {
    edges?.destroy()
    split?.destroy()
    child?.destroy()
    split = child = edges = undefined
  },
}
