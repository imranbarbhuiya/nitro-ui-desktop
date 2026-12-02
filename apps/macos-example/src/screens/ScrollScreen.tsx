import { ScrollView, ScrollViewContent, Text, View } from 'nitro-ui-renderer'

const verticalRows = Array.from({ length: 14 }, (_, index) => index + 1)
const horizontalCards = Array.from({ length: 8 }, (_, index) => index + 1)
const horizontalContentWidth = horizontalCards.length * 140 + (horizontalCards.length - 1) * 10 + 16

export function ScrollScreen() {
  return (
    <View layout={{ flex: 1, padding: 18, gap: 12 }}>
      <Text fontSize={16} fontWeight="bold" color="#111827">
        Vertical ScrollView with Nested Horizontal ScrollView
      </Text>
      <ScrollView
        showsVerticalScrollIndicator={true}
        showsHorizontalScrollIndicator={false}
        contentInsetAdjustmentBehavior="never"
        style={{ background: '#ffffff', cornerRadius: 12, borderColor: '#d7deea' }}
        layout={{ flex: 1, borderWidth: 1 }}
      >
        <ScrollViewContent layout={{ padding: 14, gap: 10 }}>
          <View layout={{ height: 92 }}>
            <ScrollView
              showsVerticalScrollIndicator={false}
              showsHorizontalScrollIndicator={true}
              contentInsetAdjustmentBehavior="never"
              style={{ background: '#f8fafc', cornerRadius: 8 }}
              layout={{ flex: 1, flexDirection: 'row' }}
            >
              <ScrollViewContent
                layout={{
                  flexDirection: 'row',
                  flexShrink: 0,
                  width: horizontalContentWidth,
                  padding: 8,
                  gap: 10,
                }}
              >
                {horizontalCards.map((card) => (
                  <View
                    key={card}
                    style={{
                      background: card % 2 === 0 ? '#2563eb' : '#0ea5e9',
                      cornerRadius: 8,
                    }}
                    layout={{ width: 140, height: 72, flexShrink: 0, justifyContent: 'center', alignItems: 'center' }}
                  >
                    <Text fontSize={14} fontWeight="semibold" color="#ffffff">
                      {`H-Card ${card}`}
                    </Text>
                  </View>
                ))}
              </ScrollViewContent>
            </ScrollView>
          </View>
          {verticalRows.map((row) => (
            <View
              key={row}
              style={{
                background: row % 2 === 0 ? '#eef2ff' : '#f1f5f9',
                cornerRadius: 8,
              }}
              layout={{ paddingVertical: 14, paddingHorizontal: 16 }}
            >
              <Text fontSize={14} fontWeight="medium" color="#1e293b">
                {`Scroll Row ${row}`}
              </Text>
            </View>
          ))}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
