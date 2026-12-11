import { useMemo, useState } from 'react'
import { Keyboard, TapGestureRecognizer, Text, TextInput, View, type TextInputEdit } from 'nitro-ui-renderer'
import { probeState } from './probeState'
import { useExampleTheme } from './theme'

/** A marked (IME composition) range as the probe logs it: `start-end`, or `none`. */
function markedRange(range: { start: number; end: number } | undefined): string {
  return range === undefined ? 'none' : `${range.start}-${range.end}`
}

/** Keeps letters only, upper-cased, at most 6: a filter doing what a max length and a keyboard type would. */
export function codeFilter(edit: TextInputEdit): string {
  probeState.input.codeEdits++
  return edit.proposedText.replace(/[^a-z]/gi, '').toUpperCase().slice(0, 6)
}

/** A single-line field with a greeting, a filtered code field, a multiline field and a button that dismisses the keyboard. */
export function InputScreen() {
  const theme = useExampleTheme()
  const [name, setName] = useState('')
  const dismissTap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      void Keyboard.dismiss().then(() => {
        probeState.input.dismissed++
      })
    }
    return [gesture]
  }, [])

  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 12 }}>
      <Text fontSize={20} fontWeight="semibold" color={theme.textStrong}>
        {name === '' ? 'Hello, stranger' : `Hello, ${name}`}
      </Text>
      <TextInput
        placeholder="Your name"
        onTextChanged={(change) => {
          probeState.input.nameChanges++
          probeState.input.name = change.text
          probeState.input.nameEvents += `text ${markedRange(change.markedTextRange)};`
          setName(change.text)
        }}
        onSelectionChanged={(change) => {
          probeState.input.nameSelections++
          probeState.input.nameEvents += `selection ${markedRange(change.markedTextRange)};`
        }}
      />
      <TextInput
        placeholder="Code: letters only, up to 6"
        onBeforeTextChange={codeFilter}
        onTextChanged={(change) => {
          probeState.input.code = change.text
        }}
      />
      <TextInput
        multiline
        placeholder="Notes"
        onTextChanged={(change) => {
          probeState.input.notes = change.text
        }}
      />
      <View style={{ background: '#2563eb', cornerRadius: 10 }} layout={{ alignSelf: 'flex-start', paddingVertical: 10, paddingHorizontal: 20 }} gestureRecognizers={dismissTap}>
        <Text fontSize={14} fontWeight="semibold" color="#ffffff">
          Dismiss keyboard
        </Text>
      </View>
    </View>
  )
}
