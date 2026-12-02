import { useCallback, useRef, useState } from 'react'
import {
  Text,
  TextInput,
  View,
  type TextInputChange,
  type TextInputRef,
} from 'nitro-ui-renderer'
import { Card, DemoButton, MetricTile, SectionHeading } from '../components/DemoPrimitives'
import type { DemoTheme } from '../theme'

export function InputScreen({ theme }: { theme: DemoTheme }) {
  const titleRef = useRef<TextInputRef | null>(null)
  const bodyRef = useRef<TextInputRef | null>(null)

  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [selectionSummary, setSelectionSummary] = useState('0–0')
  const [markedSummary, setMarkedSummary] = useState('Idle')
  const [compositionCount, setCompositionCount] = useState(0)

  const handleBodyChange = useCallback((change: TextInputChange) => {
    setBody(change.text)
    if (change.markedTextRange !== undefined) {
      setMarkedSummary(`Composing [${change.markedTextRange.start}..${change.markedTextRange.end}]`)
      setCompositionCount((count) => count + 1)
    } else {
      setMarkedSummary('Committed / Idle')
    }
  }, [])

  const handleBodySelection = useCallback((change: TextInputChange) => {
    if (change.selectedTextRange !== undefined) {
      setSelectionSummary(`${change.selectedTextRange.start}–${change.selectedTextRange.end}`)
    }
  }, [])

  const appendSnippet = useCallback(
    (snippet: string) => {
      const next = body.length === 0 ? snippet : `${body}\n${snippet}`
      bodyRef.current?.setText(next)
      setBody(next)
    },
    [body],
  )

  const words = body.trim() === '' ? 0 : body.trim().split(/\s+/).length
  const lines = body === '' ? 0 : body.split('\n').length

  return (
    <View layout={{ flex: 1, padding: 24, gap: 16 }}>
      <SectionHeading
        title="Input, IME & Undo"
        subtitle="Native NSTextView single-line and multiline composer with marked-text IME tracking, Tab focus, and Edit menu Undo/Redo."
        theme={theme}
        rightSlot={
          <View layout={{ flexDirection: 'row', gap: 8 }}>
            <DemoButton
              label="Clear All"
              compact={true}
              theme={theme}
              onPress={() => {
                titleRef.current?.setText('')
                bodyRef.current?.setText('')
                setTitle('')
                setBody('')
              }}
            />
          </View>
        }
      />

      <View layout={{ flexDirection: 'row', gap: 10 }}>
        <MetricTile label="Characters" value={String(body.length)} detail={`${words} words`} theme={theme} />
        <MetricTile label="Lines" value={String(lines)} detail={`Selection ${selectionSummary}`} theme={theme} />
        <MetricTile
          label="IME Status"
          value={markedSummary}
          detail={`Marked updates: ${compositionCount}`}
          theme={theme}
          accentColor={markedSummary.startsWith('Composing') ? theme.warning : theme.success}
        />
      </View>

      <Card theme={theme} flex={1} gap={12}>
        <View layout={{ gap: 6 }}>
          <Text fontSize={12} fontWeight="semibold" color={theme.textSecondary}>
            Document Title (Tab to move into body)
          </Text>
          <TextInput
            ref={titleRef}
            placeholder="Enter a title for this note..."
            onTextChanged={(change) => {
              setTitle(change.text)
            }}
            style={{
              background: theme.inputBg,
              cornerRadius: 8,
              borderColor: theme.inputBorder,
            }}
            layout={{ height: 38, paddingHorizontal: 12, borderWidth: 1 }}
          />
        </View>

        <View layout={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <Text fontSize={12} color={theme.textSecondary}>
            Quick insert:
          </Text>
          <DemoButton
            label="+ Heading"
            compact={true}
            theme={theme}
            onPress={() => {
              appendSnippet('## Release Checklist')
            }}
          />
          <DemoButton
            label="+ Checklist"
            compact={true}
            theme={theme}
            onPress={() => {
              appendSnippet('- [x] Verify AppKit ListView & Liquid Glass')
            }}
          />
          <DemoButton
            label="+ Code Snippet"
            compact={true}
            theme={theme}
            onPress={() => {
              appendSnippet('const fps = Math.round(1000 / frameDeltaMs)')
            }}
          />
        </View>

        <View layout={{ flex: 1, gap: 6 }}>
          <Text fontSize={12} fontWeight="semibold" color={theme.textSecondary}>
            Multiline Composer (⌘Z Undo · ⇧⌘Z Redo · Supports CJK / Dead-Key IME)
          </Text>
          <TextInput
            ref={bodyRef}
            multiline={true}
            placeholder="Start typing, compose with a Japanese/Chinese/accented IME, or press ⌘Z to test native AppKit Undo..."
            onTextChanged={handleBodyChange}
            onSelectionChanged={handleBodySelection}
            style={{
              background: theme.inputBg,
              cornerRadius: 10,
              borderColor: theme.inputBorder,
            }}
            layout={{ flex: 1, minHeight: 160, padding: 12, borderWidth: 1 }}
          />
        </View>

        <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text fontSize={11} color={theme.textTertiary}>
            {title !== '' ? `Active note: "${title}"` : 'Untitled draft'}
          </Text>
          <Text fontSize={11} color={theme.textTertiary}>
            Use Edit menu or ⌘Z / ⇧⌘Z / ⌘X / ⌘C / ⌘V
          </Text>
        </View>
      </Card>
    </View>
  )
}
