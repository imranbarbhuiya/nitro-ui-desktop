# Native controls

Use the system's own buttons, switches, sliders, pickers, sidebar list and window toolbar as React components, on macOS and Windows.

`nitro-ui-desktop` exports React components that render real AppKit controls on macOS and WinUI 3 controls on Windows inside your NitroUI views. They look and behave like the controls in other apps on the same system: they follow its appearance and accent color, work with the keyboard and screen readers, and size themselves.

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

| Component | AppKit class | Use it for | On Windows |
| --- | --- | --- | --- |
| [`Button`](button.md) | `NSButton` | Push buttons, toggle buttons, and borderless or glass buttons. | `Button`, `ToggleButton` |
| [`SegmentedControl`](segmented-control.md) | `NSSegmentedControl` | Choosing one or several options in a row of segments. | A row of `ToggleButton`s |
| [`Switch`](switch.md) | `NSSwitch` | Turning a setting on or off. | `ToggleSwitch` |
| [`Checkbox`](checkbox.md) | `NSButton` with the checkbox type | An option with a label, including a mixed state. | `CheckBox` |
| [`RadioGroup`](radio-group.md) | `NSButton` radio buttons in an `NSStackView` | Choosing one of a few options. | `RadioButton`s |
| [`Slider`](slider.md) | `NSSlider` | Choosing a value in a range. | `Slider` |
| [`Stepper`](stepper.md) | `NSStepper` | Stepping a number up or down. | Two `RepeatButton`s |
| [`ProgressIndicator`](progress-indicator.md) | `NSProgressIndicator` | A progress bar or a spinner. | `ProgressBar`, `ProgressRing` |
| [`PopUpButton`](pop-up-button.md) | `NSPopUpButton` | Choosing one option from a menu, or a pull-down menu of actions. | `ComboBox`, `DropDownButton` |
| [`ComboBox`](combo-box.md) | `NSComboBox` | A text field with suggestions. | Editable `ComboBox` |
| [`SearchField`](search-field.md) | `NSSearchField` | Search and filter fields. | `TextBox` with search and clear buttons |
| [`DatePicker`](date-picker.md) | `NSDatePicker` | Dates and times, as a field or a calendar. | `CalendarDatePicker`, `CalendarView`, `TimePicker` |
| [`ColorWell`](color-well.md) | `NSColorWell` | Choosing a color with the system color picker. | `Button` with a `ColorPicker` |
| [`SourceList`](source-list.md) | `NSOutlineView` with the source list style | A sidebar with sections, icons, badges, and nesting. | `ListView` |
| [`WindowToolbar`](window-toolbar.md) | `NSToolbar` | The toolbar at the top of the window. | A bar under the title bar |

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

Text fields work a little differently, so typing stays smooth. `ComboBox`, `SearchField`, and toolbar `search` items with `searchValue` keep what the person types while they edit, so the caret and input-method composition aren't disturbed. A value you never accept is reverted when editing ends. A value you set that differs from the field's text is written right away, even while the person edits. A submit right after typing waits up to 100 ms for the value you set, so it carries your version of the text; without one it carries the text as typed. A submit from choosing a list item, or from a `SearchField` with `sendsWholeSearchString`, doesn't wait. During input-method composition, such as typing Japanese, `onValueChange` receives only committed text, not the marked text; a value you set while the person composes replaces the composed text when composition ends.

## Common props

Every control except `WindowToolbar` takes the props every NitroUI view takes, such as `layout` and `style`, except `children`: controls don't render child views. They also take some of these:

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `size` | `ControlSize` | `'regular'` | Control size: `'mini'`, `'small'`, `'regular'`, or `'large'`. Changes the control's height and font. |
| `disabled` | `boolean` | `false` | Dims the control and ignores input. Not on `ProgressIndicator`. |
| `tooltip` | `string` | None | Tooltip shown when the pointer rests on the control. |
| `accessibilityLabel` | `string` | None | Label a screen reader reads. Set it on controls without visible text. |
| `tintColor` | `ColorValue` | System accent | Accent color, on `Button`, `SegmentedControl`, `Checkbox`, `RadioGroup`, `Slider`, `PopUpButton`, `DatePicker` (text color), and `SourceList` (icon color). `Switch` and `ProgressIndicator` have no `tintColor` and always use the system accent color. |

```ts
type ControlSize = 'mini' | 'small' | 'regular' | 'large'
```

## Sizing

Controls measure themselves, so you can leave out `width` and `height`. Set `layout.width` to make a control wider, such as a slider or a search field. A layout that gives a control less room than it needs shrinks it.

Some controls start at a minimum size when nothing else sets one: `Slider` 140 points wide, `SearchField` 180, `ComboBox` 160, and a bar `ProgressIndicator` 160. `SourceList` is 220 points wide and as tall as its rows; give it `layout={{ flex: 1 }}` in a sidebar.

## SF Symbols

Props named `symbolName` take an [SF Symbol](https://developer.apple.com/sf-symbols/) name, such as `'plus'` or `'sidebar.leading'`. A name that doesn't exist on the running macOS version shows no icon.

Windows draws the symbols below with the closest icon of its own icon font. Any other name shows no icon there, and a button without a title shows its `accessibilityLabel` instead. To use another icon on Windows, pass its character from [Segoe Fluent Icons](https://learn.microsoft.com/windows/apps/design/style/segoe-fluent-icons-font), such as `'\uE706'`.

<details>
<summary>Symbols Windows has an icon for</summary>

`airplane`, `alarm`, `alarm.fill`, `archivebox`, `archivebox.fill`, `arrow.2.circlepath`, `arrow.clockwise`, `arrow.counterclockwise`, `arrow.down`, `arrow.down.circle`, `arrow.left`, `arrow.right`, `arrow.triangle.2.circlepath`, `arrow.up`, `arrow.up.circle`, `arrow.up.right`, `arrowtriangle.down.fill`, `arrowtriangle.left.fill`, `arrowtriangle.right.fill`, `arrowtriangle.up.fill`, `backward.end.fill`, `backward.fill`, `bag`, `bag.fill`, `battery.0`, `battery.100`, `battery.100.bolt`, `battery.25`, `battery.50`, `bell`, `bell.fill`, `bell.slash`, `bell.slash.fill`, `bolt`, `bolt.fill`, `book`, `book.fill`, `bookmark`, `bookmark.fill`, `briefcase`, `briefcase.fill`, `bubble.left`, `bubble.left.and.bubble.right`, `bubble.left.and.bubble.right.fill`, `bubble.left.fill`, `bubble.right`, `bubble.right.fill`, `building.columns`, `building.columns.fill`, `bus`, `bus.fill`, `calendar`, `calendar.circle`, `camera`, `camera.fill`, `car`, `car.fill`, `cart`, `cart.fill`, `chart.bar`, `chart.bar.fill`, `chart.line.downtrend.xyaxis`, `chart.line.uptrend.xyaxis`, `chart.pie`, `chart.pie.fill`, `chart.xyaxis.line`, `checklist`, `checkmark`, `checkmark.circle`, `checkmark.circle.fill`, `checkmark.square`, `checkmark.square.fill`, `chevron.down`, `chevron.left`, `chevron.right`, `chevron.up`, `circle`, `circle.fill`, `clock`, `clock.arrow.circlepath`, `clock.fill`, `cloud`, `cloud.fill`, `cpu`, `creditcard`, `creditcard.fill`, `cup.and.saucer`, `cup.and.saucer.fill`, `desktopcomputer`, `display`, `doc`, `doc.fill`, `doc.on.doc`, `doc.on.doc.fill`, `doc.text`, `doc.text.fill`, `drop`, `drop.fill`, `ellipsis`, `ellipsis.circle`, `envelope`, `envelope.fill`, `exclamationmark`, `exclamationmark.circle`, `exclamationmark.circle.fill`, `exclamationmark.triangle`, `exclamationmark.triangle.fill`, `eye`, `eye.fill`, `eye.slash`, `eye.slash.fill`, `face.smiling`, `face.smiling.inverse`, `ferry`, `ferry.fill`, `figure.run`, `figure.walk`, `film`, `film.fill`, `flag`, `flag.fill`, `flashlight.on.fill`, `folder`, `folder.badge.plus`, `folder.fill`, `forward.end.fill`, `forward.fill`, `function`, `gamecontroller`, `gamecontroller.fill`, `gear`, `gearshape`, `gearshape.fill`, `gift`, `gift.fill`, `globe`, `graduationcap`, `graduationcap.fill`, `hammer`, `hammer.fill`, `hand.thumbsdown`, `hand.thumbsdown.fill`, `hand.thumbsup`, `hand.thumbsup.fill`, `headphones`, `heart`, `heart.fill`, `heart.slash`, `house`, `house.fill`, `icloud`, `icloud.and.arrow.down`, `icloud.fill`, `info.circle`, `info.circle.fill`, `iphone`, `key`, `key.fill`, `keyboard`, `ladybug`, `ladybug.fill`, `laptopcomputer`, `leaf`, `leaf.fill`, `lightbulb`, `lightbulb.fill`, `line.3.horizontal`, `line.3.horizontal.decrease`, `link`, `list.bullet`, `location`, `location.fill`, `lock`, `lock.fill`, `lock.open`, `lock.open.fill`, `magnifyingglass`, `map`, `map.fill`, `mappin`, `mappin.and.ellipse`, `mappin.circle.fill`, `medal`, `medal.fill`, `megaphone`, `megaphone.fill`, `message`, `message.fill`, `mic`, `mic.fill`, `mic.slash`, `mic.slash.fill`, `minus`, `minus.circle`, `minus.circle.fill`, `moon`, `moon.fill`, `moon.zzz`, `moon.zzz.fill`, `music.note`, `network`, `paintbrush`, `paintbrush.fill`, `paintpalette`, `paintpalette.fill`, `paperclip`, `paperplane`, `paperplane.fill`, `pause`, `pause.circle`, `pause.circle.fill`, `pause.fill`, `pencil`, `percent`, `person`, `person.2`, `person.2.fill`, `person.3`, `person.3.fill`, `person.badge.plus`, `person.circle`, `person.circle.fill`, `person.fill`, `phone`, `phone.down`, `phone.down.fill`, `phone.fill`, `photo`, `photo.fill`, `photo.on.rectangle`, `pin`, `pin.fill`, `play`, `play.circle`, `play.circle.fill`, `play.fill`, `plus`, `plus.circle`, `plus.circle.fill`, `power`, `printer`, `printer.fill`, `puzzlepiece`, `puzzlepiece.fill`, `questionmark`, `questionmark.circle`, `questionmark.circle.fill`, `repeat`, `repeat.1`, `rosette`, `shield`, `shield.fill`, `shippingbox`, `shippingbox.fill`, `shuffle`, `sidebar.leading`, `sidebar.left`, `sidebar.right`, `sidebar.trailing`, `slider.horizontal.3`, `speaker.slash`, `speaker.slash.fill`, `speaker.wave.2`, `speaker.wave.2.fill`, `square`, `square.and.arrow.down`, `square.and.arrow.up`, `square.and.pencil`, `square.grid.2x2`, `square.grid.2x2.fill`, `star`, `star.fill`, `star.leadinghalf.filled`, `stop`, `stop.fill`, `stopwatch`, `stopwatch.fill`, `sun.max`, `sun.max.fill`, `sun.min`, `sun.min.fill`, `tag`, `tag.fill`, `target`, `terminal`, `terminal.fill`, `timer`, `tram`, `tram.fill`, `trash`, `trash.fill`, `tray`, `tray.fill`, `tray.full`, `tray.full.fill`, `video`, `video.fill`, `waveform.path.ecg`, `wifi`, `wifi.slash`, `wind`, `wrench`, `wrench.and.screwdriver`, `wrench.fill`, `xmark`, `xmark.circle`, `xmark.circle.fill`

</details>

## On Windows

The controls take the same props on Windows and look as Windows' own do, so they differ in size and in a few details:

- `Switch` has one size.
- `tintColor` sets the color of the same part as on macOS. In high contrast mode, controls without a `tintColor` use the colors the user picked.
- The [button](button.md#on-windows), [pop-up button](pop-up-button.md#on-windows), [color well](color-well.md#on-windows), [date picker](date-picker.md#on-windows), [source list](source-list.md#on-windows) and [window toolbar](window-toolbar.md#on-windows) guides list what is different there.

## On iOS and Android

> [!WARNING]
> Rendering one of these controls on iOS or Android fails when NitroUI creates the view.

Use `isDesktopSupported()` to choose between a native control and a shared NitroUI component.

```tsx
import { Switch, isDesktopSupported } from 'nitro-ui-desktop'
import { Text, View } from 'nitro-ui-renderer'
import { SharedToggle } from './SharedToggle' // Your cross-platform component

export function SyncSetting({ enabled, onChange }: { enabled: boolean; onChange: (next: boolean) => void }) {
  return (
    <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text>Sync notes</Text>
      {isDesktopSupported() ? (
        <Switch value={enabled} onValueChange={onChange} accessibilityLabel="Sync notes" />
      ) : (
        <SharedToggle value={enabled} onChange={onChange} />
      )}
    </View>
  )
}
```

Importing the components is safe on every platform. See [macOS-only code](../macos-only-code.md#guard-nitro-ui-desktop).
