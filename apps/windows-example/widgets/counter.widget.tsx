import { Column, DateText, defineWidget, Text, Widgets } from 'nitro-ui-widgets'

interface CounterData {
  count: number
  updated: Date
}

function isStored(value: unknown): value is { count: number; updated: number } {
  return typeof value === 'object' && value !== null && 'count' in value && typeof value.count === 'number' && 'updated' in value && typeof value.updated === 'number'
}

export default defineWidget<CounterData>({
  kind: 'counter',
  displayName: 'Counter',
  description: 'The count from the example app.',
  families: ['small', 'medium'],
  placeholder: { count: 0, updated: new Date(0) },
  timeline() {
    const stored = Widgets.getData('counter')
    const data = isStored(stored) ? { count: stored.count, updated: new Date(stored.updated) } : { count: 0, updated: new Date() }
    return { entries: [{ date: new Date(), data: data }], refresh: 'never' }
  },
  render(data) {
    return (
      <Column alignment="start" spacing={4}>
        <Text variant="caption" color="secondary">NitroUI count</Text>
        <Text size={40} weight="bold" monospaced>{`${data.count}`}</Text>
        <DateText date={data.updated} format="relative" color="secondary" />
      </Column>
    )
  },
})
