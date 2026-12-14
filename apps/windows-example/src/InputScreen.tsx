import { useEffect, useMemo, useRef, useState } from 'react'
import { Keyboard, TapGestureRecognizer, Text, TextInput, View, type TextInputEdit, type TextInputRef } from 'nitro-ui-renderer'
import { probeActions, probeState } from './probeState'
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

/** `lines` lines of text, `1` to `lines`; empty for 0. */
function linesOf(lines: number): string {
  return Array.from({ length: lines }, (_, index) => String(index + 1)).join('\n')
}

/**
 A single-line field with a greeting, a filtered code field, a multiline field and a button that dismisses the keyboard.
 Below them, an input that takes its height from its text: nothing re-renders when it is edited, so it lays its tree out
 itself.
 */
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

  const selfSizingRef = useRef<TextInputRef | null>(null)
  useEffect(() => {
    probeActions.inputSelfSizingSetText = (lines = 0) => selfSizingRef.current?.setText(linesOf(lines))
    return () => {
      delete probeActions.inputSelfSizingSetText
    }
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
      <View layout={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
        <View layout={{ width: 260, gap: 4 }}>
          {/* `height: undefined` removes the fixed height a multiline TextInput has by default. */}
          <TextInput
            ref={selfSizingRef}
            multiline={true}
            placeholder="Self-sizing"
            style={{ background: theme.card, borderColor: theme.border }}
            layout={{ height: undefined, padding: 6, borderWidth: 1 }}
          />
          <Text fontSize={12} color={theme.textStrong}>
            Below the self-sizing input
          </Text>
        </View>
      </View>
    </View>
  )
}
