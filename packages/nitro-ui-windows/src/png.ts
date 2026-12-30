import { deflateSync, inflateSync } from 'node:zlib'

/** RGBA pixels, 8 bits a channel, not premultiplied, top row first. */
export interface Pixels {
  width: number
  height: number
  data: Uint8Array
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (const byte of data) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array): Buffer {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(data.length, 0)
  header.write(type, 4, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([header.subarray(4), data])), 0)
  return Buffer.concat([header, data, crc])
}

export function encodePng({ width, height, data }: Pixels): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const stride = width * 4
  const rows = Buffer.alloc(height * (stride + 1))
  for (let y = 0; y < height; y++) rows.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array())])
}

/** Samples per pixel by PNG color type: gray, RGB, palette, gray with alpha, RGBA. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

/** Decodes a PNG with 8 or 16 bits a channel. Throws for one that is damaged, interlaced or has fewer bits. */
export function decodePng(file: Buffer): Pixels {
  if (file.length < 33 || !SIGNATURE.equals(file.subarray(0, 8))) throw new Error('it is not a PNG')
  const width = file.readUInt32BE(16)
  const height = file.readUInt32BE(20)
  const depth = file[24] ?? 0
  const type = file[25] ?? 0
  const channels = CHANNELS[type]
  if (channels === undefined || (depth !== 8 && depth !== 16)) throw new Error(`it has ${depth} bits a channel; save it with 8`)
  if (file[28] !== 0) throw new Error('it is interlaced; save it without interlacing')
  const compressed: Buffer[] = []
  let palette = Buffer.alloc(0)
  let transparency = Buffer.alloc(0)
  for (let offset = 8; offset + 12 <= file.length; ) {
    const length = file.readUInt32BE(offset)
    const name = file.toString('ascii', offset + 4, offset + 8)
    const body = file.subarray(offset + 8, offset + 8 + length)
    if (name === 'PLTE') palette = Buffer.from(body)
    else if (name === 'tRNS') transparency = Buffer.from(body)
    else if (name === 'IDAT') compressed.push(body)
    else if (name === 'IEND') break
    offset += length + 12
  }
  const bytes = depth / 8
  // The one color a gray or RGB picture shows as transparent. tRNS gives each sample two bytes, whatever the depth.
  const clear = (type === 0 || type === 2) && transparency.length === channels * 2 ? transparency.filter((_, index) => bytes === 2 || index % 2 === 1) : undefined
  const pixel = channels * bytes
  const stride = width * pixel
  const raw = inflateSync(Buffer.concat(compressed), { maxOutputLength: height * (stride + 1) })
  if (raw.length !== height * (stride + 1)) throw new Error('it is cut short')
  const data = new Uint8Array(width * height * 4)
  let previous = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1)
    const filter = raw[start] ?? 0
    const row = new Uint8Array(raw.subarray(start + 1, start + 1 + stride))
    unfilter(filter, row, previous, pixel)
    for (let x = 0; x < width; x++) {
      // The high byte of a 16-bit sample.
      const sample = (channel: number) => row[x * pixel + channel * bytes] ?? 0
      const first = sample(0)
      const alpha = clear?.every((byte, index) => row[x * pixel + index] === byte) === true ? 0 : 255
      const rgba =
        type === 3
          ? [palette[first * 3] ?? 0, palette[first * 3 + 1] ?? 0, palette[first * 3 + 2] ?? 0, transparency[first] ?? 255]
          : channels <= 2
            ? [first, first, first, channels === 2 ? sample(1) : alpha]
            : [first, sample(1), sample(2), channels === 4 ? sample(3) : alpha]
      data.set(rgba, (y * width + x) * 4)
    }
    previous = row
  }
  return { width: width, height: height, data: data }
}

/** Undoes a PNG row filter in place. `pixel` is the bytes in a pixel. */
function unfilter(filter: number, row: Uint8Array, above: Uint8Array, pixel: number): void {
  if (filter > 4) throw new Error('it is damaged')
  for (let i = 0; i < row.length; i++) {
    const left = i >= pixel ? (row[i - pixel] ?? 0) : 0
    const up = above[i] ?? 0
    const corner = i >= pixel ? (above[i - pixel] ?? 0) : 0
    let predicted = 0
    if (filter === 1) predicted = left
    else if (filter === 2) predicted = up
    else if (filter === 3) predicted = (left + up) >> 1
    else if (filter === 4) {
      const estimate = left + up - corner
      const [toLeft, toUp, toCorner] = [Math.abs(estimate - left), Math.abs(estimate - up), Math.abs(estimate - corner)]
      predicted = toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner
    }
    row[i] = ((row[i] ?? 0) + predicted) & 0xff
  }
}

/** Scales `image` down (or up) to a `size` square, averaging the pixels each new one covers. */
export function resizeSquare(image: Pixels, size: number): Pixels {
  const data = new Uint8Array(size * size * 4)
  const scaleX = image.width / size
  const scaleY = image.height / size
  for (let y = 0; y < size; y++) {
    const top = y * scaleY
    const bottom = (y + 1) * scaleY
    for (let x = 0; x < size; x++) {
      const left = x * scaleX
      const right = (x + 1) * scaleX
      const sum = [0, 0, 0]
      let alpha = 0
      let area = 0
      for (let sy = Math.floor(top); sy < Math.min(Math.ceil(bottom), image.height); sy++) {
        const rowWeight = Math.min(sy + 1, bottom) - Math.max(sy, top)
        for (let sx = Math.floor(left); sx < Math.min(Math.ceil(right), image.width); sx++) {
          const weight = rowWeight * (Math.min(sx + 1, right) - Math.max(sx, left))
          const offset = (sy * image.width + sx) * 4
          // Weighted by alpha, so transparent pixels don't darken the edges.
          const opacity = (image.data[offset + 3] ?? 0) * weight
          for (let c = 0; c < 3; c++) sum[c] = (sum[c] ?? 0) + (image.data[offset + c] ?? 0) * opacity
          alpha += opacity
          area += weight
        }
      }
      const offset = (y * size + x) * 4
      if (alpha > 0) for (let c = 0; c < 3; c++) data[offset + c] = Math.round((sum[c] ?? 0) / alpha)
      data[offset + 3] = Math.round(alpha / area)
    }
  }
  return { width: size, height: size, data: data }
}
