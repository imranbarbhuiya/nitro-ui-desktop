// Windows: image files for the image checks, generated in memory (nothing is read from disk). Each format is written
// by hand, so the checks do not depend on the decoder they test to make their inputs.
import { Buffer } from 'node:buffer'
import { constants, crc32, deflateRawSync, deflateSync } from 'node:zlib'

export type Rgb = readonly [number, number, number]

// ------------------------------------------------------------------------------------------- PNG
export function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([length, body, checksum])
}

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function pngHeader(width: number, height: number, depth: number, colorType: number, interlaced: boolean): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = depth
  header[9] = colorType
  header[12] = interlaced ? 1 : 0
  return header
}

/** A PNG of one color, `width` by `height` (grayscale when `gray`), or with `pixels` as its compressed data. */
export function makePng(width: number, height: number, gray: boolean, rgb: Rgb, pixels?: Buffer): Buffer {
  let data = pixels
  if (data === undefined) {
    const channels = gray ? 1 : 3
    const row = Buffer.alloc(1 + width * channels)
    for (let x = 0; x < width; x++) {
      if (gray) row[1 + x] = rgb[0]
      else row.set(rgb, 1 + x * 3)
    }
    data = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))
  }
  return Buffer.concat([pngSignature, pngChunk('IHDR', pngHeader(width, height, 8, gray ? 0 : 2, false)), pngChunk('IDAT', data), pngChunk('IEND', Buffer.alloc(0))])
}

/** A zlib stream of `length` zero bytes, made of one compressed block repeated: about a thousandth of `length`. */
function zlibZeros(length: number): Buffer {
  const piece = 16 * 1024 * 1024
  // Full flushes end each piece on a byte boundary with an empty history, so pieces can follow each other.
  const whole = deflateRawSync(Buffer.alloc(piece), { finishFlush: constants.Z_FULL_FLUSH })
  const parts: Buffer[] = [Buffer.from([0x78, 0x01])]
  for (let index = 0; index < Math.floor(length / piece); index++) parts.push(whole)
  if (length % piece > 0) parts.push(deflateRawSync(Buffer.alloc(length % piece), { finishFlush: constants.Z_FULL_FLUSH }))
  parts.push(deflateRawSync(Buffer.alloc(0)))
  // Adler-32 of zeros: the sum of the bytes is 0, so a = 1 and b = length.
  const adler = Buffer.alloc(4)
  adler.writeUInt32BE((((length % 65521) << 16) | 1) >>> 0)
  parts.push(adler)
  return Buffer.concat(parts)
}

/**
 A transparent 16-bit RGBA PNG, interlaced (Adam7) when `interlaced`: 8 bytes a pixel in the decoder, about a thousandth
 of that on the wire.
 */
export function makeDeepPng(width: number, height: number, interlaced: boolean): Buffer {
  const passes = interlaced
    ? [
        [0, 0, 8, 8],
        [4, 0, 8, 8],
        [0, 4, 4, 8],
        [2, 0, 4, 4],
        [0, 2, 2, 4],
        [1, 0, 2, 2],
        [0, 1, 1, 2],
      ]
    : [[0, 0, 1, 1]]
  let length = 0
  for (const [x, y, stepX, stepY] of passes) {
    const columns = width > x ? Math.ceil((width - x) / stepX) : 0
    const rows = height > y ? Math.ceil((height - y) / stepY) : 0
    if (columns > 0 && rows > 0) length += rows * (1 + columns * 8)
  }
  // Every filter byte (none) and every sample is 0.
  return Buffer.concat([pngSignature, pngChunk('IHDR', pngHeader(width, height, 16, 6, interlaced)), pngChunk('IDAT', zlibZeros(length)), pngChunk('IEND', Buffer.alloc(0))])
}

// ------------------------------------------------------------------------------------------- Pixels
/**
 The color of pixel (`x`, `y`): one color, or with `quadrants` red at the top left, green at the top right, blue at
 the bottom left and white at the bottom right, so a check can tell how the image was turned.
 */
function colorAt(x: number, y: number, width: number, height: number, quadrants: boolean, rgb: Rgb): Rgb {
  if (!quadrants) return rgb
  const right = x >= width / 2
  const bottom = y >= height / 2
  if (!bottom) return right ? [0, 255, 0] : [255, 0, 0]
  return right ? [255, 255, 255] : [0, 0, 255]
}

// ------------------------------------------------------------------------------------------- TIFF
/**
 An RGB TIFF in one strip, deflate-compressed unless `raw`, with an Orientation tag when `orientation` is given,
 little-endian unless `bigEndian`.
 */
export function makeTiff(width: number, height: number, orientation: number | undefined, quadrants: boolean, rgb: Rgb, raw: boolean, bigEndian = false): Buffer {
  const rows: Buffer[] = []
  let previous: Buffer | undefined
  let previousKey = ''
  for (let y = 0; y < height; y++) {
    const key = quadrants ? String(y >= height / 2) : ''
    if (previous === undefined || key !== previousKey) {
      previous = Buffer.alloc(width * 3)
      for (let x = 0; x < width; x++) previous.set(colorAt(x, y, width, height, quadrants, rgb), x * 3)
      previousKey = key
    }
    rows.push(previous)
  }
  const pixels = Buffer.concat(rows)
  const strip = raw ? pixels : deflateSync(pixels)
  type Entry = [tag: number, type: number, count: number, value: number]
  const SHORT = 3
  const LONG = 4
  // Header (8), then the bits per sample (6), then the strip, then the directory.
  const bitsOffset = 8
  const stripOffset = 14
  const entries: Entry[] = [
    [256, LONG, 1, width],
    [257, LONG, 1, height],
    [258, SHORT, 3, bitsOffset],
    [259, SHORT, 1, raw ? 1 : 8],
    [262, SHORT, 1, 2],
    [273, LONG, 1, stripOffset],
    ...(orientation === undefined ? [] : ([[274, SHORT, 1, orientation]] as Entry[])),
    [277, SHORT, 1, 3],
    [278, LONG, 1, height],
    [279, LONG, 1, strip.length],
    [284, SHORT, 1, 1],
  ]
  const directoryOffset = stripOffset + strip.length + (strip.length % 2)
  const u16 = (buffer: Buffer, value: number, at: number) => (bigEndian ? buffer.writeUInt16BE(value, at) : buffer.writeUInt16LE(value, at))
  const u32 = (buffer: Buffer, value: number, at: number) => (bigEndian ? buffer.writeUInt32BE(value, at) : buffer.writeUInt32LE(value, at))
  const header = Buffer.alloc(14)
  header.write(bigEndian ? 'MM' : 'II', 0, 'latin1')
  u16(header, 42, 2)
  u32(header, directoryOffset, 4)
  u16(header, 8, 8)
  u16(header, 8, 10)
  u16(header, 8, 12)
  const directory = Buffer.alloc(2 + entries.length * 12 + 4)
  u16(directory, entries.length, 0)
  entries.forEach(([tag, type, count, value], index) => {
    const at = 2 + index * 12
    u16(directory, tag, at)
    u16(directory, type, at + 2)
    u32(directory, count, at + 4)
    // A SHORT kept in the entry sits in its first two bytes, in either byte order.
    if (type === SHORT && count === 1) u16(directory, value, at + 8)
    else u32(directory, value, at + 8)
  })
  return Buffer.concat([header, strip, Buffer.alloc(strip.length % 2), directory])
}

// ------------------------------------------------------------------------------------------- JPEG
/** Writes bits most significant first, stuffing a 0 after each 0xFF byte as JPEG requires. */
class BitWriter {
  private bytes: number[] = []
  private current = 0
  private count = 0
  write(value: number, length: number) {
    for (let bit = length - 1; bit >= 0; bit--) {
      this.current = (this.current << 1) | ((value >> bit) & 1)
      this.count++
      if (this.count === 8) this.flushByte()
    }
  }
  private flushByte() {
    this.bytes.push(this.current)
    if (this.current === 0xff) this.bytes.push(0)
    this.current = 0
    this.count = 0
  }
  /** Pads the last byte with 1 bits. */
  finish(): Buffer {
    if (this.count > 0) this.write((1 << (8 - this.count)) - 1, 8 - this.count)
    return Buffer.from(this.bytes)
  }
}

function segment(marker: number, body: Buffer): Buffer {
  const head = Buffer.alloc(4)
  head.writeUInt16BE(0xff00 | marker, 0)
  head.writeUInt16BE(body.length + 2, 2)
  return Buffer.concat([head, body])
}

/** DC table: categories 0 to 11, each a 4-bit code (0000 to 1011). AC table: EOB and the EOB runs, each 4 bits. */
const dcSymbols = Array.from({ length: 12 }, (_, index) => index)
const acSymbols = Array.from({ length: 15 }, (_, index) => index << 4)

function huffmanTable(classAndId: number, symbols: number[]): Buffer {
  const counts = Buffer.alloc(16)
  counts[3] = symbols.length
  return Buffer.concat([Buffer.from([classAndId]), counts, Buffer.from(symbols)])
}

function category(value: number): number {
  let magnitude = Math.abs(value)
  let bits = 0
  while (magnitude > 0) {
    bits++
    magnitude >>= 1
  }
  return bits
}

function writeDc(bits: BitWriter, difference: number) {
  const size = category(difference)
  bits.write(dcSymbols.indexOf(size), 4)
  if (size > 0) bits.write(difference >= 0 ? difference : difference + (1 << size) - 1, size)
}

/** Ends `blocks` blocks of AC coefficients at once with EOB runs (progressive), each at most 32767. */
function writeEobRuns(bits: BitWriter, blocks: number) {
  let left = blocks
  while (left > 0) {
    const run = Math.min(left, 32767)
    const size = Math.floor(Math.log2(run))
    bits.write(acSymbols.indexOf(size << 4), 4)
    if (size > 0) bits.write(run - (1 << size), size)
    left -= run
  }
}

/**
 How an EXIF segment is written: little-endian (the default), big-endian (`mm`), after an XMP APP1 segment (`xmp`, so
 the first APP1 is not the Exif one), or broken so that a reader must not use it: its directory's offset past the
 segment's end (`offset`), its tag stored as a LONG (`type`), or its one entry cut off by the segment's end (`cut`).
 */
export type ExifForm = 'ii' | 'mm' | 'xmp' | 'offset' | 'type' | 'cut'

/** An XMP APP1 segment, which some cameras and editors write before the Exif one. */
function xmpSegment(): Buffer {
  const packet = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></x:xmpmeta>'
  return segment(0xe1, Buffer.from(`http://ns.adobe.com/xap/1.0/\0${packet}`, 'latin1'))
}

/** An EXIF APP1 segment with only an Orientation tag. */
function exifOrientation(orientation: number, form: ExifForm = 'ii'): Buffer {
  const big = form === 'mm'
  const tiff = Buffer.alloc(8 + 2 + 12 + 4)
  const u16 = (value: number, at: number) => (big ? tiff.writeUInt16BE(value, at) : tiff.writeUInt16LE(value, at))
  const u32 = (value: number, at: number) => (big ? tiff.writeUInt32BE(value, at) : tiff.writeUInt32LE(value, at))
  tiff.write(big ? 'MM' : 'II', 0, 'latin1')
  u16(42, 2)
  u32(form === 'offset' ? 0xfffffff0 : 8, 4)
  u16(1, 8)
  u16(0x0112, 10)
  u16(form === 'type' ? 4 : 3, 12)
  u32(1, 14)
  u16(orientation, 18)
  const body = form === 'cut' ? tiff.subarray(0, 8 + 2 + 6) : tiff
  return segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), body]))
}

/** How a JPEG is laid out beyond baseline or progressive. */
export interface JpegLayout {
  /** How the EXIF orientation is written (see `ExifForm`). */
  exif?: ExifForm
  /** Baseline with one scan per component instead of one interleaved scan: a decoder keeps every coefficient for it too. */
  separateScans?: boolean
  /** A stray byte (0x00) before the frame header, which decoders skip. */
  strayByte?: boolean
}

/**
 A JPEG of one color, three components at full resolution, baseline or progressive (a DC scan, then one AC scan per
 component that ends every block with EOB runs), with an EXIF orientation when `orientation` is given. A progressive
 decoder keeps every coefficient (2 bytes for each sample) until the last scan.
 */
export function makeJpeg(width: number, height: number, rgb: Rgb, progressive: boolean, orientation?: number, layout: JpegLayout = {}): Buffer {
  const [r, g, b] = rgb
  const luma = 0.299 * r + 0.587 * g + 0.114 * b
  const levels = [luma, -0.168736 * r - 0.331264 * g + 0.5 * b + 128, 0.5 * r - 0.418688 * g - 0.081312 * b + 128]
  // With every quantizer 1, the DC coefficient of a flat block is 8 times its level shifted by 128.
  const dc = levels.map((level) => Math.round(8 * (Math.min(255, Math.max(0, level)) - 128)))
  const blocks = Math.ceil(width / 8) * Math.ceil(height / 8)
  const frame = Buffer.alloc(6 + 9)
  frame[0] = 8
  frame.writeUInt16BE(height, 1)
  frame.writeUInt16BE(width, 3)
  frame[5] = 3
  for (let component = 0; component < 3; component++) frame.set([component + 1, 0x11, 0], 6 + component * 3)
  const parts = [Buffer.from([0xff, 0xd8])]
  if (orientation !== undefined && layout.exif === 'xmp') parts.push(xmpSegment())
  if (orientation !== undefined) parts.push(exifOrientation(orientation, layout.exif))
  parts.push(segment(0xdb, Buffer.concat([Buffer.from([0]), Buffer.alloc(64, 1)])))
  if (layout.strayByte) parts.push(Buffer.from([0x00]))
  parts.push(segment(progressive ? 0xc2 : 0xc0, frame))
  parts.push(segment(0xc4, Buffer.concat([huffmanTable(0x00, dcSymbols), huffmanTable(0x10, acSymbols)])))
  const scanHeader = (components: number[], start: number, end: number) =>
    segment(0xda, Buffer.from([components.length, ...components.flatMap((id) => [id, 0x00]), start, end, 0]))
  if (!progressive && layout.separateScans) {
    for (let component = 1; component <= 3; component++) {
      parts.push(scanHeader([component], 0, 63))
      const bits = new BitWriter()
      for (let block = 0; block < blocks; block++) {
        writeDc(bits, block === 0 ? (dc[component - 1] ?? 0) : 0)
        bits.write(0, 4) // EOB
      }
      parts.push(bits.finish())
    }
  } else if (!progressive) {
    parts.push(scanHeader([1, 2, 3], 0, 63))
    const bits = new BitWriter()
    for (let block = 0; block < blocks; block++) {
      for (let component = 0; component < 3; component++) {
        writeDc(bits, block === 0 ? (dc[component] ?? 0) : 0)
        bits.write(0, 4) // EOB
      }
    }
    parts.push(bits.finish())
  } else {
    parts.push(scanHeader([1, 2, 3], 0, 0))
    const bits = new BitWriter()
    for (let block = 0; block < blocks; block++) {
      for (let component = 0; component < 3; component++) writeDc(bits, block === 0 ? (dc[component] ?? 0) : 0)
    }
    parts.push(bits.finish())
    for (let component = 1; component <= 3; component++) {
      parts.push(scanHeader([component], 1, 63))
      const ac = new BitWriter()
      writeEobRuns(ac, blocks)
      parts.push(ac.finish())
    }
  }
  parts.push(Buffer.from([0xff, 0xd9]))
  return Buffer.concat(parts)
}

// ------------------------------------------------------------------------------------------- GIF, BMP, ICO
/**
 A GIF of `width` by `height` in four colors (the quadrants' colors). Its LZW codes stay 3 bits wide: a clear code
 comes before every two pixels, so the table never grows past them.
 */
export function makeGif(width: number, height: number): Buffer {
  const header = Buffer.alloc(13)
  header.write('GIF89a', 0, 'latin1')
  header.writeUInt16LE(width, 6)
  header.writeUInt16LE(height, 8)
  header[10] = 0x80 | 0x01 // a global table of 4 colors
  const palette = Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255])
  const descriptor = Buffer.alloc(10)
  descriptor[0] = 0x2c
  descriptor.writeUInt16LE(width, 5)
  descriptor.writeUInt16LE(height, 7)
  const codes: number[] = []
  let pixel = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixel % 2 === 0) codes.push(4)
      codes.push((y >= height / 2 ? 2 : 0) + (x >= width / 2 ? 1 : 0))
      pixel++
    }
  }
  codes.push(5)
  // Least significant bit first.
  const bytes: number[] = []
  let current = 0
  let count = 0
  for (const code of codes) {
    current |= code << count
    count += 3
    while (count >= 8) {
      bytes.push(current & 0xff)
      current >>= 8
      count -= 8
    }
  }
  if (count > 0) bytes.push(current & 0xff)
  const blocks: Buffer[] = []
  for (let offset = 0; offset < bytes.length; offset += 255) {
    const piece = bytes.slice(offset, offset + 255)
    blocks.push(Buffer.from([piece.length, ...piece]))
  }
  return Buffer.concat([header, palette, descriptor, Buffer.from([2]), ...blocks, Buffer.from([0, 0x3b])])
}

/** A 24-bit BMP (rows bottom up, each padded to 4 bytes) of the quadrants. */
export function makeBmp(width: number, height: number): Buffer {
  const rowSize = Math.ceil((width * 3) / 4) * 4
  const pixels = Buffer.alloc(rowSize * height)
  for (let y = 0; y < height; y++) {
    const row = height - 1 - y
    for (let x = 0; x < width; x++) {
      const [r, g, b] = colorAt(x, y, width, height, true, [0, 0, 0])
      pixels.set([b, g, r], row * rowSize + x * 3)
    }
  }
  const header = Buffer.alloc(54)
  header.write('BM', 0, 'latin1')
  header.writeUInt32LE(54 + pixels.length, 2)
  header.writeUInt32LE(54, 10)
  header.writeUInt32LE(40, 14)
  header.writeInt32LE(width, 18)
  header.writeInt32LE(height, 22)
  header.writeUInt16LE(1, 26)
  header.writeUInt16LE(24, 28)
  header.writeUInt32LE(pixels.length, 34)
  header.writeInt32LE(2835, 38)
  header.writeInt32LE(2835, 42)
  return Buffer.concat([header, pixels])
}

/** An ICO with one image, a 32-bit RGBA PNG of one color (the form icons embed PNG in), at most 256 a side. */
export function makeIco(width: number, height: number, rgb: Rgb): Buffer {
  const row = Buffer.alloc(1 + width * 4)
  for (let x = 0; x < width; x++) row.set([...rgb, 255], 1 + x * 4)
  const data = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))
  const image = Buffer.concat([pngSignature, pngChunk('IHDR', pngHeader(width, height, 8, 6, false)), pngChunk('IDAT', data), pngChunk('IEND', Buffer.alloc(0))])
  return icoAround(image, width, height)
}

/** An ICO whose one image is `image`, a PNG, whatever size it claims (the directory says 256 for anything larger). */
export function icoAround(image: Buffer, width: number, height: number): Buffer {
  const header = Buffer.alloc(22)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(1, 4)
  header[6] = width >= 256 ? 0 : width
  header[7] = height >= 256 ? 0 : height
  header.writeUInt16LE(1, 10)
  header.writeUInt16LE(32, 12)
  header.writeUInt32LE(image.length, 14)
  header.writeUInt32LE(22, 18)
  return Buffer.concat([header, image])
}
