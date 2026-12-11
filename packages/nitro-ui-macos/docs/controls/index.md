# Native controls

Use AppKit controls such as buttons, switches, sliders, pickers, a sidebar source list, and the window toolbar as React components.

`nitro-ui-desktop` exports React components that render real AppKit controls inside your NitroUI views. They look and behave like the controls in other Mac apps: they follow the system appearance and accent color, support keyboard navigation and VoiceOver, and size themselves the way AppKit does.

## Install

The controls ship in `nitro-ui-desktop`. See [Desktop APIs](../desktop-apis/index.md#install) to install it.

## An example

```tsx
import { useState } from 'react'
import { Button, Checkbox, PopUpButton, Slider, isDesktopSupported } from 'nitro-ui-desktop'
import { Text, View } from 'nitro-ui-renderer'

export function ExportSettings({ onExport }: { onExport: (settings: { format: string; quality: number; includeImages: boolean }) => void }) {
  const [format, setFormat] = useState('pdf')
  const [quality, setQuality] = useState(80)
  const [includeImages, setIncludeImages] = useState(true)

  if (!isDesktopSupported()) return null

  return (
    <View layout={{ padding: 20, gap: 12, alignItems: 'flex-start' }}>
      <Text fontWeight="semibold">Export</Text>
      <PopUpButton
        options={[
          { id: 'pdf', label: 'PDF' },
          { id: 'md', label: 'Markdown' },
          { id: 'html', label: 'HTML' },
        ]}
        selectedId={format}
        onSelect={setFormat}
      />
      <Slider value={quality} min={10} max={100} tickMarks={10} onValueChange={setQuality} layout={{ width: 240 }} />
      <Checkbox label="Include images" checked={includeImages} onChange={setIncludeImages} />
      <Button title="Export" variant="default" onPress={() => onExport({ format, quality, includeImages })} />
    </View>
  )
}
```

## Controls

| Component | AppKit class | Use it for |
| --- | --- | --- |
| [`Button`](button.md) | `NSButton` | Push buttons, toggle buttons, and borderless or glass buttons. |
| [`SegmentedControl`](segmented-control.md) | `NSSegmentedControl` | Choosing one or several options in a row of segments. |
| [`Switch`](switch.md) | `NSSwitch` | Turning a setting on or off. |
| [`Checkbox`](checkbox.md) | `NSButton` with the checkbox type | An option with a label, including a mixed state. |
| [`RadioGroup`](radio-group.md) | `NSButton` radio buttons in an `NSStackView` | Choosing one of a few options. |
| [`Slider`](slider.md) | `NSSlider` | Choosing a value in a range. |
| [`Stepper`](stepper.md) | `NSStepper` | Stepping a number up or down. |
| [`ProgressIndicator`](progress-indicator.md) | `NSProgressIndicator` | A progress bar or a spinner. |
| [`PopUpButton`](pop-up-button.md) | `NSPopUpButton` | Choosing one option from a menu, or a pull-down menu of actions. |
| [`ComboBox`](combo-box.md) | `NSComboBox` | A text field with suggestions. |
| [`SearchField`](search-field.md) | `NSSearchField` | Search and filter fields. |
| [`DatePicker`](date-picker.md) | `NSDatePicker` | Dates and times, as a field or a calendar. |
| [`ColorWell`](color-well.md) | `NSColorWell` | Choosing a color with the system color picker. |
| [`SourceList`](source-list.md) | `NSOutlineView` with the source list style | A sidebar with sections, icons, badges, and nesting. |
| [`WindowToolbar`](window-toolbar.md) | `NSToolbar` | The toolbar at the top of the window. |

## Controlled values

Every control that has a value is controlled: you pass the value as a prop and update it in the change callback. When someone changes the control, it calls your callback with the proposed value. If you don't update the prop, the control goes back to the value you passed.

```tsx
const [enabled, setEnabled] = useState(true)

// Follows the person's clicks
<Switch value={enabled} onValueChange={setEnabled} />

// Stays on: the switch moves back after each click
<Switch value={true} onValueChange={() => {}} />
```

This also lets you reject or adjust a change, such as snapping a slider to a step or refusing to turn off the last enabled option.

Text fields work a little differently, so typing stays smooth. `ComboBox`, `SearchField`, and toolbar `search` items with `searchValue` keep what the person types while they edit, so the caret and input-method composition aren't disturbed. A value you never accept is reverted when editing ends. A value you set that differs from the field's text is written right away, even while the person edits. During input-method composition, such as typing Japanese, `onValueChange` receives only committed text, not the marked text; a value you set while the person composes replaces the composed text when composition ends.

## Common props

Every control except `WindowToolbar` takes the props every NitroUI view takes, such as `layout` and `style`, except `children`: controls don't render child views. They also take some of these:

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `size` | `ControlSize` | `'regular'` | AppKit control size: `'mini'`, `'small'`, `'regular'`, or `'large'`. Changes the control's height and font. |
| `disabled` | `boolean` | `false` | Dims the control and ignores input. Not on `ProgressIndicator`. |
| `tooltip` | `string` | None | Tooltip shown when the pointer rests on the control. |
| `accessibilityLabel` | `string` | None | Label VoiceOver reads. Set it on controls without visible text. |
| `tintColor` | `ColorValue` | System accent | Accent color, on `Button`, `SegmentedControl`, `Checkbox`, `RadioGroup`, `Slider`, `PopUpButton`, `DatePicker` (text color), and `SourceList` (icon color). `Switch` and `ProgressIndicator` have no `tintColor` and always use the system accent color. |

```ts
type ControlSize = 'mini' | 'small' | 'regular' | 'large'
```

## Sizing

Controls measure themselves the way AppKit does, so you can leave out `width` and `height`. Set `layout.width` to make a control wider, such as a slider or a search field. A layout that gives a control less room than it needs shrinks it.

Some controls start at a minimum size when nothing else sets one: `Slider` 140 points wide, `SearchField` 180, `ComboBox` 160, and a bar `ProgressIndicator` 160. `SourceList` is 220 points wide and as tall as its rows; give it `layout={{ flex: 1 }}` in a sidebar.

## SF Symbols

Props named `symbolName` take an [SF Symbol](https://developer.apple.com/sf-symbols/) name, such as `'plus'` or `'sidebar.leading'`. A name that doesn't exist on the running macOS version shows no icon. SF Symbols are macOS-only; other desktop platforms ignore them.

## On iOS and Android

> [!WARNING]
> The native classes behind these components only exist in the macOS app. Rendering one on iOS or Android fails when NitroUI creates the view.

Render them only on desktop, and render a shared NitroUI component on mobile:

```tsx
import { Switch, isDesktopSupported } from 'nitro-ui-desktop'
import { Text, View } from 'nitro-ui-renderer'
import { MobileToggle } from './MobileToggle' // Your component for iOS and Android

export function SyncSetting({ enabled, onChange }: { enabled: boolean; onChange: (next: boolean) => void }) {
  return (
    <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text>Sync notes</Text>
      {isDesktopSupported() ? (
        <Switch value={enabled} onValueChange={onChange} accessibilityLabel="Sync notes" />
      ) : (
        <MobileToggle value={enabled} onChange={onChange} />
      )}
    </View>
  )
}
```

Importing the components is safe on every platform. See [macOS-only code](../macos-only-code.md#guard-nitro-ui-desktop).
