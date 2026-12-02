import { ImageFactory, type Image as HybridImage } from 'nitro-ui-renderer/hybrids'

interface AvatarPalette {
  bg1: [number, number, number]
  bg2: [number, number, number]
  accent: [number, number, number]
}

const palettes: readonly AvatarPalette[] = [
  { bg1: [37, 99, 235], bg2: [14, 165, 233], accent: [224, 242, 254] },
  { bg1: [124, 58, 237], bg2: [236, 72, 153], accent: [252, 231, 243] },
  { bg1: [5, 150, 105], bg2: [20, 184, 166], accent: [209, 250, 229] },
  { bg1: [217, 119, 6], bg2: [249, 115, 22], accent: [254, 243, 199] },
  { bg1: [220, 38, 38], bg2: [244, 63, 94], accent: [254, 226, 226] },
  { bg1: [79, 70, 229], bg2: [59, 130, 246], accent: [224, 231, 255] },
  { bg1: [8, 145, 178], bg2: [6, 182, 212], accent: [207, 250, 254] },
  { bg1: [147, 51, 234], bg2: [99, 102, 241], accent: [243, 232, 255] },
]

function lerpChannel(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t)
}

function generateProceduralAvatar(seed: number): HybridImage {
  const size = 48
  const bytes = new Uint8Array(size * size * 4)
  const palette = palettes[seed % palettes.length] ?? {
    bg1: [37, 99, 235] as [number, number, number],
    bg2: [14, 165, 233] as [number, number, number],
    accent: [224, 242, 254] as [number, number, number],
  }
  const variant = Math.floor(seed / palettes.length) % 3
  const half = (size - 1) / 2

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x - half) / half
      const dy = (y - half) / half
      const dist = Math.sqrt(dx * dx + dy * dy)
      const offset = (y * size + x) * 4

      if (dist > 1.0) {
        bytes[offset] = 0
        bytes[offset + 1] = 0
        bytes[offset + 2] = 0
        bytes[offset + 3] = 0
        continue
      }

      const grad = Math.min(1, Math.max(0, (x + y) / (size * 2)))
      let r = lerpChannel(palette.bg1[0], palette.bg2[0], grad)
      let g = lerpChannel(palette.bg1[1], palette.bg2[1], grad)
      let b = lerpChannel(palette.bg1[2], palette.bg2[2], grad)

      // Draw crisp geometric emblem in code (head/shoulders silhouette, diamond, or dual rings).
      let inShape = false
      if (variant === 0) {
        const headDist = Math.sqrt(dx * dx + (dy + 0.22) * (dy + 0.22))
        const bodyDist = Math.sqrt((dx * 0.85) * (dx * 0.85) + (dy - 0.62) * (dy - 0.62))
        inShape = headDist < 0.30 || (bodyDist < 0.52 && dy > 0.12)
      } else if (variant === 1) {
        const manhattan = Math.abs(dx) + Math.abs(dy)
        inShape = manhattan < 0.56 && manhattan > 0.22
      } else {
        const ringA = Math.sqrt((dx + 0.2) * (dx + 0.2) + dy * dy)
        const ringB = Math.sqrt((dx - 0.2) * (dx - 0.2) + dy * dy)
        inShape = ringA < 0.32 || ringB < 0.32
      }

      if (inShape) {
        r = lerpChannel(r, palette.accent[0], 0.82)
        g = lerpChannel(g, palette.accent[1], 0.82)
        b = lerpChannel(b, palette.accent[2], 0.82)
      }

      // Soft anti-aliased edge on the circular avatar boundary.
      const edgeAlpha = dist > 0.92 ? Math.max(0, Math.min(1, (1.0 - dist) / 0.08)) : 1.0
      bytes[offset] = r
      bytes[offset + 1] = g
      bytes[offset + 2] = b
      bytes[offset + 3] = Math.round(edgeAlpha * 255)
    }
  }

  return ImageFactory.loadFromRawPixelData({
    buffer: bytes.buffer,
    width: size,
    height: size,
    pixelFormat: 'RGBA',
  })
}

let cachedPool: HybridImage[] | undefined

export function getProceduralAvatarPool(): readonly HybridImage[] {
  if (cachedPool === undefined) {
    const pool: HybridImage[] = []
    for (let i = 0; i < 24; i += 1) {
      pool.push(generateProceduralAvatar(i))
    }
    cachedPool = pool
  }
  return cachedPool
}
