# SearchField

A native search field (`NSSearchField` on macOS) for searching and filtering, with a magnifying glass and a clear button.

Use it above a list to filter it as people type, or as a search box that runs a query when they press Return. For a search field in the window's toolbar, use a `'search'` item in [`WindowToolbar`](window-toolbar.md#search).

## Filter as people type

```tsx
import { useMemo, useState } from 'react'
import { SearchField } from 'nitro-ui-desktop'
import { Text, View } from 'nitro-ui-renderer'

export function NoteFinder({ notes }: { notes: { id: string; title: string }[] }) {
  const [query, setQuery] = useState('')
  const matches = useMemo(
    () => notes.filter((note) => note.title.toLowerCase().includes(query.toLowerCase())),
    [notes, query],
  )

  return (
    <View layout={{ flex: 1, gap: 8, padding: 12 }}>
      <SearchField value={query} placeholder="Search notes" onValueChange={setQuery} layout={{ width: 280 }} />
      <Text>{`${matches.length} notes`}</Text>
    </View>
  )
}
```

`value` is controlled. Each edit calls `onValueChange` with the proposed text. The field keeps what the person types while they edit, so the caret and input-method composition aren't disturbed; text you never accept is reverted when editing ends. See [Controlled values](index.md#controlled-values).

## Submit and cancel

- `onSubmit` runs when the person presses Return, with the field's text.
- `onCancel` runs when they press Escape or click the clear button (the x in the field). `onValueChange('')` runs once first, unless `value` is already empty.
- Deleting the last character by hand calls only `onValueChange('')`, not `onCancel`.

```tsx
<SearchField
  value={query}
  onValueChange={setQuery}
  onSubmit={(text) => runSearch(text)}
  onCancel={() => clearResults()}
/>
```

### Search on Return

With `sendsWholeSearchString`, `onValueChange` doesn't run on each keystroke. It runs when the person presses Return, with the whole text, and when they clear the field with the clear button or Escape. Deleting the text by hand is reported at the next Return. Use it when each search is expensive, such as a network query:

```tsx
<SearchField
  value={query}
  sendsWholeSearchString
  onValueChange={(text) => {
    setQuery(text)
    void fetchResults(text)
  }}
/>
```

Leave it `false` for fields that filter as people type.

## Focus the field

A ref exposes `focus()`, which makes the field take keyboard focus. It returns `false` when the field isn't in a window or refuses focus.

```tsx
import { useEffect, useRef } from 'react'
import { SearchField, type SearchFieldHandle } from 'nitro-ui-desktop'

export function FocusedSearch({ query, onChange }: { query: string; onChange: (text: string) => void }) {
  const ref = useRef<SearchFieldHandle | null>(null)
  useEffect(() => {
    ref.current?.focus()
  }, [])
  return <SearchField ref={ref} value={query} onValueChange={onChange} />
}
```

## Props

```ts
interface SearchFieldProps extends Omit<SharedViewProps, 'children'>, RefAttributes<SearchFieldHandle> {
  value: string
  placeholder?: string
  sendsWholeSearchString?: boolean
  disabled?: boolean
  size?: ControlSize
  tooltip?: string
  accessibilityLabel?: string
  onValueChange?: (value: string) => void
  onSubmit?: (value: string) => void
  onCancel?: () => void
}
```

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `value` | `string` | Required | Text in the field. |
| `placeholder` | `string` | None | Gray text shown when the field is empty. |
| `sendsWholeSearchString` | `boolean` | `false` | Call `onValueChange` on Return and when the clear button or Escape clears the field, instead of on every keystroke. |
| `disabled` | `boolean` | `false` | Dims the field and ignores input. |
| `size` | `ControlSize` | `'regular'` | Control size. |
| `tooltip` | `string` | None | Tooltip text. |
| `accessibilityLabel` | `string` | None | Screen reader label. |
| `onValueChange` | `(value: string) => void` | None | Called with the proposed text on each edit. |
| `onSubmit` | `(value: string) => void` | None | Called when Return is pressed. |
| `onCancel` | `() => void` | None | Called when Escape is pressed or the clear button is clicked, after `onValueChange('')` (skipped when `value` is already empty). |
| `ref` | `Ref<SearchFieldHandle>` | None | Exposes `focus()`. |

```ts
interface SearchFieldHandle {
  focus(): boolean
}
```

The field is at least 180 points wide. `SearchField` has no `tintColor`. See [Common props](index.md#common-props).
