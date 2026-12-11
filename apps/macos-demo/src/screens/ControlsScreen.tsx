import { useState } from 'react'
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
  type ControlSize,
  type RadioOption,
  type SegmentedSegment,
  type SelectOption,
  type SourceListItem,
} from 'nitro-ui-desktop'
import { ScrollView, ScrollViewContent, Text, View } from 'nitro-ui-renderer'
import { Card, SectionHeading } from '../components/DemoPrimitives'
import type { DemoTheme } from '../theme'

const sizeSegments: SegmentedSegment[] = [
  { id: 'small', label: 'Small' },
  { id: 'regular', label: 'Regular' },
  { id: 'large', label: 'Large' },
]

const viewSegments: SegmentedSegment[] = [
  { id: 'day', label: 'Day', symbolName: 'sun.max' },
  { id: 'week', label: 'Week', symbolName: 'calendar' },
  { id: 'month', label: 'Month', symbolName: 'calendar.badge.clock' },
]

const densityOptions: RadioOption[] = [
  { id: 'compact', label: 'Compact' },
  { id: 'standard', label: 'Standard' },
  { id: 'wide', label: 'Wide' },
]

const mailboxOptions: SelectOption[] = [
  { id: 'inbox', label: 'Inbox', symbolName: 'tray' },
  { id: 'archive', label: 'Archive', symbolName: 'archivebox' },
  { id: 'sep-1', label: '', isSeparator: true },
  { id: 'drafts', label: 'Drafts', symbolName: 'doc.text' },
  { id: 'sent', label: 'Sent', symbolName: 'paperplane' },
]

const cityItems: string[] = [
  'San Francisco',
  'New York',
  'London',
  'Tokyo',
  'Zurich',
  'Lisbon',
]

const sampleTree: SourceListItem[] = [
  { id: 'hdr-folders', label: 'Folders', isSection: true },
  { id: 'f-inbox', parentId: 'hdr-folders', label: 'All Inboxes', symbolName: 'tray.2', badge: '24' },
  { id: 'f-starred', parentId: 'hdr-folders', label: 'Starred', symbolName: 'star', badge: '4' },
  { id: 'f-projects', parentId: 'hdr-folders', label: 'Projects', symbolName: 'folder' },
  { id: 'f-q4', parentId: 'f-projects', label: 'Q4 Launch', symbolName: 'doc.text' },
  { id: 'f-design', parentId: 'f-projects', label: 'Design Review', symbolName: 'paintbrush' },
]

const defaultDateMs = Date.UTC(2026, 11, 14, 10, 30, 0)

export function ControlsScreen({ theme }: { theme: DemoTheme }) {
  const [sizeIndex, setSizeIndex] = useState(1)
  const controlSize: ControlSize =
    sizeIndex === 0 ? 'small' : sizeIndex === 2 ? 'large' : 'regular'

  const [pressCount, setPressCount] = useState(0)
  const [pinned, setPinned] = useState(true)
  const [viewIndex, setViewIndex] = useState(1)
  const [notificationsOn, setNotificationsOn] = useState(true)
  const [autoSave, setAutoSave] = useState(true)
  const [mixedCheck, setMixedCheck] = useState(true)
  const [density, setDensity] = useState('standard')
  const [volume, setVolume] = useState(64)
  const [mailbox, setMailbox] = useState('inbox')
  const [city, setCity] = useState('San Francisco')
  const [fieldQuery, setFieldQuery] = useState('')
  const [dateMs, setDateMs] = useState(defaultDateMs)
  const [accentHex, setAccentHex] = useState('#007affff')
  const [selectedFolder, setSelectedFolder] = useState('f-inbox')
  const [expandedFolders, setExpandedFolders] = useState<string[]>(['f-projects'])
  const [lockSwitch, setLockSwitch] = useState(false)

  const formattedDate = new Date(dateMs).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })

  return (
    <ScrollView
      showsVerticalScrollIndicator={true}
      showsHorizontalScrollIndicator={false}
      contentInsetAdjustmentBehavior="never"
      layout={{ flex: 1 }}
    >
      <ScrollViewContent layout={{ padding: 22, gap: 14 }}>
        <SectionHeading
          title="Controls"
          subtitle="Native AppKit controls with intrinsic sizing, keyboard focus, and accessibility."
          theme={theme}
          rightSlot={
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text fontSize={12} color={theme.textSecondary}>
                Control Size
              </Text>
              <SegmentedControl
                segments={sizeSegments}
                selectedIndex={sizeIndex}
                onSelect={(index) => {
                  setSizeIndex(index)
                }}
              />
            </View>
          }
        />

        <View layout={{ flexDirection: 'row', gap: 14 }}>
          <Card theme={theme} flex={1} gap={12}>
            <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
                Buttons
              </Text>
              <Text fontSize={11} color={theme.textTertiary}>
                {`Clicks: ${pressCount} · ${pinned ? 'Pinned' : 'Unpinned'}`}
              </Text>
            </View>
            <View layout={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Button
                title="Default"
                variant="default"
                size={controlSize}
                onPress={() => {
                  setPressCount((c) => c + 1)
                }}
              />
              <Button
                title="Push"
                variant="push"
                size={controlSize}
                onPress={() => {
                  setPressCount((c) => c + 1)
                }}
              />
              <Button
                title="Glass"
                variant="glass"
                symbolName="sparkles"
                size={controlSize}
                onPress={() => {
                  setPressCount((c) => c + 1)
                }}
              />
              <Button
                title="Delete"
                variant="destructive"
                size={controlSize}
                onPress={() => {
                  setPressCount(0)
                }}
              />
            </View>
            <View layout={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Button
                title={pinned ? 'Pinned' : 'Pin'}
                symbolName="pin"
                role="toggle"
                pressed={pinned}
                size={controlSize}
                onPressedChange={(next) => {
                  setPinned(next)
                }}
              />
              <Button
                symbolName="plus"
                accessibilityLabel="Add"
                tooltip="Add item"
                size={controlSize}
                onPress={() => {
                  setPressCount((c) => c + 1)
                }}
              />
              <Button
                symbolName="square.and.arrow.up"
                accessibilityLabel="Share"
                tooltip="Share"
                size={controlSize}
                onPress={() => {
                  setPressCount((c) => c + 1)
                }}
              />
              <Button title="Disabled" disabled={true} size={controlSize} />
            </View>
          </Card>

          <Card theme={theme} flex={1} gap={12}>
            <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
              Selection Controls
            </Text>
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <SegmentedControl
                segments={viewSegments}
                selectedIndex={viewIndex}
                size={controlSize}
                onSelect={(index) => {
                  setViewIndex(index)
                }}
              />
              <Text fontSize={12} color={theme.textSecondary}>
                {viewSegments[viewIndex]?.label ?? ''}
              </Text>
            </View>
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
              <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Switch
                  value={notificationsOn}
                  size={controlSize}
                  onValueChange={(next) => {
                    if (!lockSwitch) {
                      setNotificationsOn(next)
                    }
                  }}
                />
                <Text fontSize={12} color={theme.textPrimary}>
                  {notificationsOn ? 'Alerts On' : 'Alerts Off'}
                </Text>
              </View>
              <Checkbox
                label="Lock switch"
                checked={lockSwitch}
                size={controlSize}
                onChange={(next) => {
                  setLockSwitch(next)
                }}
              />
              <Checkbox
                label="Auto-save"
                checked={autoSave}
                size={controlSize}
                onChange={(next) => {
                  setAutoSave(next)
                }}
              />
              <Checkbox
                label="Mixed"
                checked={false}
                mixed={mixedCheck}
                size={controlSize}
                onChange={() => {
                  setMixedCheck((prev) => !prev)
                }}
              />
            </View>
            <RadioGroup
              options={densityOptions}
              selectedId={density}
              orientation="horizontal"
              spacing={10}
              size={controlSize}
              onSelect={(id) => {
                setDensity(id)
              }}
            />
          </Card>
        </View>

        <View layout={{ flexDirection: 'row', gap: 14 }}>
          <Card theme={theme} flex={1} gap={12}>
            <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
                Sliders, Steppers & Progress
              </Text>
              <Text fontSize={12} fontWeight="semibold" color={theme.accent}>
                {`${Math.round(volume)}%`}
              </Text>
            </View>
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Slider
                value={volume}
                min={0}
                max={100}
                tickMarks={5}
                size={controlSize}
                onValueChange={(next) => {
                  setVolume(Math.round(next))
                }}
                layout={{ flex: 1 }}
              />
              <Stepper
                value={volume}
                min={0}
                max={100}
                step={5}
                size={controlSize}
                onValueChange={(next) => {
                  setVolume(Math.round(next))
                }}
              />
            </View>
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <ProgressIndicator
                variant="bar"
                value={volume}
                min={0}
                max={100}
                size={controlSize}
                layout={{ flex: 1 }}
              />
              <ProgressIndicator
                variant="spinner"
                indeterminate={true}
                size="small"
                tooltip="Activity indicator"
              />
            </View>
          </Card>

          <Card theme={theme} flex={1} gap={12}>
            <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
              Menus, Fields & Pickers
            </Text>
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <PopUpButton
                options={mailboxOptions}
                selectedId={mailbox}
                size={controlSize}
                onSelect={(id) => {
                  setMailbox(id)
                }}
              />
              <ComboBox
                items={cityItems}
                value={city}
                placeholder="Choose a city"
                size={controlSize}
                onValueChange={(next) => {
                  setCity(next)
                }}
                layout={{ width: 164 }}
              />
              <SearchField
                value={fieldQuery}
                placeholder="Filter tags"
                size={controlSize}
                onValueChange={(next) => {
                  setFieldQuery(next)
                }}
                layout={{ flex: 1, minWidth: 140 }}
              />
            </View>
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
              <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text fontSize={12} color={theme.textSecondary}>
                  Date
                </Text>
                <DatePicker
                  timestampMs={dateMs}
                  mode="date"
                  pickerStyle="field"
                  size={controlSize}
                  onValueChange={(next) => {
                    setDateMs(next)
                  }}
                />
                <Text fontSize={11} color={theme.textTertiary}>
                  {formattedDate}
                </Text>
              </View>
              <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text fontSize={12} color={theme.textSecondary}>
                  Color
                </Text>
                <ColorWell
                  color={accentHex}
                  wellStyle="minimal"
                  size={controlSize}
                  onColorChange={(_rgba, hex) => {
                    setAccentHex(hex)
                  }}
                />
                <Text fontSize={11} color={theme.textTertiary}>
                  {accentHex.slice(0, 7).toUpperCase()}
                </Text>
              </View>
            </View>
          </Card>
        </View>

        <Card theme={theme} gap={10}>
          <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
              Nested Source List
            </Text>
            <Text fontSize={12} color={theme.textSecondary}>
              {`Selected: ${selectedFolder} · City: ${city} · Mailbox: ${mailbox}`}
            </Text>
          </View>
          <View
            style={{ background: theme.subtleBg, cornerRadius: 8, borderColor: theme.cardBorder }}
            layout={{ height: 184, borderWidth: 1, overflow: 'hidden' }}
          >
            <SourceList
              items={sampleTree}
              selectedId={selectedFolder}
              expandedIds={expandedFolders}
              size={controlSize}
              onSelect={(id) => {
                setSelectedFolder(id)
              }}
              onToggleExpand={(id, expanded) => {
                setExpandedFolders((prev) => {
                  if (expanded) {
                    return prev.includes(id) ? prev : [...prev, id]
                  }
                  return prev.filter((entry) => entry !== id)
                })
              }}
              layout={{ flex: 1 }}
            />
          </View>
        </Card>
      </ScrollViewContent>
    </ScrollView>
  )
}
