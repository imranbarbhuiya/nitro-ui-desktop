import { useMemo } from 'react'
import { Image, Text, View } from 'nitro-ui-renderer'
import { ImageFactory, ImageLoader } from 'nitro-ui-renderer/hybrids'
import abelFont from '../assets/Abel-Regular.ttf'
import landscape from '../assets/landscape.png'
import { useExampleTheme } from '../theme'

function createCheckerboardImage() {
  const width = 64
  const height = 64
  const bytes = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4
      const dark = ((x >> 3) + (y >> 3)) % 2 === 0
      bytes[offset] = dark ? 37 : 191
      bytes[offset + 1] = dark ? 99 : 219
      bytes[offset + 2] = dark ? 235 : 254
      bytes[offset + 3] = 255
    }
  }
  return ImageFactory.loadFromRawPixelData({
    buffer: bytes.buffer,
    width: width,
    height: height,
    pixelFormat: 'RGBA',
  })
}

export function ImageFontsScreen() {
  const theme = useExampleTheme()
  const symbolImage = useMemo(() => ImageFactory.loadFromSymbol('star.fill'), [])
  const asyncEncodedLoader = useMemo(() => {
    return new ImageLoader(async () => {
      const checker = createCheckerboardImage()
      const encoded = await checker.toEncodedImageDataAsync('png', 100)
      return encoded.buffer
    })
  }, [])

  return (
    <View layout={{ flex: 1, padding: 20, gap: 14 }}>
      <View
        style={{ background: theme.surface, cornerRadius: 12, borderColor: theme.border }}
        layout={{ padding: 14, gap: 10, borderWidth: 1 }}
      >
        <Text fontSize={16} fontWeight="bold" color={theme.textStrong}>
          Bundled PNG Resize Modes, Tinted SF Symbol & Async ImageLoader
        </Text>
        <View layout={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <View layout={{ alignItems: 'center', gap: 4 }}>
            <Image
              image={landscape}
              resizeMode="cover"
              style={{ background: theme.chip, cornerRadius: 8 }}
              layout={{ width: 92, height: 64 }}
            />
            <Text fontSize={11} color={theme.textMuted}>
              cover
            </Text>
          </View>
          <View layout={{ alignItems: 'center', gap: 4 }}>
            <Image
              image={landscape}
              resizeMode="contain"
              style={{ background: theme.chip, cornerRadius: 8 }}
              layout={{ width: 92, height: 64 }}
            />
            <Text fontSize={11} color={theme.textMuted}>
              contain
            </Text>
          </View>
          <View layout={{ alignItems: 'center', gap: 4 }}>
            <Image
              image={landscape}
              resizeMode="stretch"
              style={{ background: theme.chip, cornerRadius: 8 }}
              layout={{ width: 92, height: 64 }}
            />
            <Text fontSize={11} color={theme.textMuted}>
              stretch
            </Text>
          </View>
          <View layout={{ alignItems: 'center', gap: 4 }}>
            <Image
              image={landscape}
              resizeMode="center"
              style={{ background: theme.chip, cornerRadius: 8 }}
              layout={{ width: 92, height: 64 }}
            />
            <Text fontSize={11} color={theme.textMuted}>
              center
            </Text>
          </View>
          <View layout={{ alignItems: 'center', gap: 4 }}>
            <Image
              image={symbolImage}
              resizeMode="contain"
              style={{
                tintColor: '#2563eb',
                filter: [{ dropShadow: { offsetX: 0, offsetY: 3, standardDeviation: 3, color: '#00000044' } }],
              }}
              layout={{ width: 52, height: 52 }}
            />
            <Text fontSize={11} color={theme.textMuted}>
              tinted symbol
            </Text>
          </View>
          <View layout={{ alignItems: 'center', gap: 4 }}>
            <Image
              image={asyncEncodedLoader}
              resizeMode="cover"
              style={{ background: theme.chip, cornerRadius: 8 }}
              layout={{ width: 64, height: 64 }}
            />
            <Text fontSize={11} color={theme.textMuted}>
              loader PNG
            </Text>
          </View>
        </View>
      </View>

      <View
        style={{ background: theme.surface, cornerRadius: 12, borderColor: theme.border }}
        layout={{ padding: 14, gap: 8, borderWidth: 1 }}
      >
        <Text fontSize={16} fontWeight="bold" color={theme.textStrong}>
          Bundled Custom Font (Asset Catalog)
        </Text>
        <Text font={abelFont} fontSize={26} color={theme.isDark ? '#93c5fd' : '#1e3a8a'}>
          Abel Regular 26pt rendered via CoreText
        </Text>
        <Text fontSize={13} color={theme.textMuted}>
          System Regular 13pt for comparison
        </Text>
      </View>
    </View>
  )
}
