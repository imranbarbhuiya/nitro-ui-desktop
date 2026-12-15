// Checks of Image, ImageFactory and ImageLoader on Windows, run by the native self-test (windows/native/SelfTest.cpp)
// through the Images screen, which records each result line in `probeState.images`. Remote images come from
// test-server/server.ts, on loopback only.
import { type Image, ImageFactory, type ImageLoader } from 'nitro-ui-renderer/hybrids'
import huge from './assets/huge.svg'
import logo from './assets/logo.svg'
import { BASE } from './networkTests/testServer'
import { probeState } from './probeState'

type Check = {
  name: string
  /** Resolves with what was seen if the check passed; throws with what was seen if not. */
  run: () => Promise<string>
}

/** The loaders the Images screen shows, which some checks ask again. */
export type ImageCheckLoaders = { modes: ImageLoader }

const oneLine = (text: string) => text.replace(/[\t\r\n]+/g, ' ')
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const sleep = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds))

function outcome(run: () => unknown): string {
  try {
    const value = run()
    return value === undefined ? 'accepted' : `accepted: ${String(value)}`
  } catch (error) {
    return messageOf(error)
  }
}

async function outcomeAsync(run: () => Promise<unknown>): Promise<string> {
  try {
    const value = await run()
    return value === undefined ? 'accepted' : `accepted: ${String(value)}`
  } catch (error) {
    return messageOf(error)
  }
}

/** The BGRA bytes of `image`, as a plain array. */
function bgra(image: Image): number[] {
  const raw = image.toRawPixelData()
  if (raw.pixelFormat !== 'BGRA') throw new Error(`pixel format ${raw.pixelFormat}`)
  return Array.from(new Uint8Array(raw.buffer))
}

const size = (image: Image) => `${image.width}x${image.height}`

async function bytesOf(path: string): Promise<ArrayBuffer> {
  const response = await fetch(`${BASE}${path}`)
  return response.arrayBuffer()
}

async function requests(id: string): Promise<number> {
  const response = await fetch(`${BASE}/image/count?id=${id}`)
  return ((await response.json()) as { requests: number }).requests
}

function latin1(text: string): ArrayBuffer {
  const bytes = new Uint8Array(text.length)
  for (let index = 0; index < text.length; index++) bytes[index] = text.charCodeAt(index)
  return bytes.buffer
}

function svg(width: string, height: string, body = '<rect width="10" height="10" fill="red"/>', prolog = ''): ArrayBuffer {
  return latin1(`${prolog}<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}">${body}</svg>`)
}

/** `run`'s outcome and how long it took, or that it was still running after `limit` ms (it is not cancelled). */
async function timed(run: () => Promise<unknown>, limit: number): Promise<{ outcome: string; ms: number }> {
  const started = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve(`still running after ${limit} ms`), limit)
  })
  const outcome = await Promise.race([outcomeAsync(run), late])
  clearTimeout(timer)
  return { outcome, ms: Date.now() - started }
}

/** The quadrant colors of a decoded image (top left, top right, bottom left, bottom right), as names. */
function quadrants(image: Image): string {
  const raw = image.toRawPixelData()
  const bytes = new Uint8Array(raw.buffer)
  const name = (x: number, y: number) => {
    const at = (Math.floor(y) * raw.width + Math.floor(x)) * 4
    const [b, g, r] = [bytes[at] ?? 0, bytes[at + 1] ?? 0, bytes[at + 2] ?? 0]
    if (r > 200 && g > 200 && b > 200) return 'white'
    if (r > 200 && g < 60 && b < 60) return 'red'
    if (g > 200 && r < 60 && b < 60) return 'green'
    if (b > 200 && r < 60 && g < 60) return 'blue'
    return `${r},${g},${b}`
  }
  const [w, h] = [raw.width, raw.height]
  return [name(w / 4, h / 4), name((3 * w) / 4, h / 4), name(w / 4, (3 * h) / 4), name((3 * w) / 4, (3 * h) / 4)].join(' ')
}

/** What each EXIF orientation shows of an image with red, green, blue and white quadrants (in that reading order). */
const orientedQuadrants: Record<number, string> = {
  1: 'red green blue white',
  2: 'green red white blue',
  3: 'white blue green red',
  4: 'blue white red green',
  5: 'red blue green white',
  6: 'blue red white green',
  7: 'white green blue red',
  8: 'green white red blue',
}

function checks(loaders: ImageCheckLoaders): Check[] {
  return [
    {
      name: 'ImageFactory makes blank images and Image transforms them (resize, rotate, crop, mirror, render into)',
      run: async () => {
        const red = ImageFactory.createBlankImage(4, 3, true, { r: 1, g: 0, b: 0, a: 1 })
        const pixel = bgra(red).slice(0, 4).join(',')
        const resized = red.resize(8, 6)
        const rotated = await red.rotateAsync(90)
        const cropped = red.crop(1, 1, 3, 3)
        const pair = ImageFactory.loadFromRawPixelData(
          { buffer: new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]).buffer, width: 2, height: 1, pixelFormat: 'RGBA' },
          false,
        )
        const mirrored = bgra(pair.mirrorHorizontally()).join(',')
        const canvas = ImageFactory.createBlankImage(4, 4, true)
        const composed = bgra(canvas.renderInto(ImageFactory.createBlankImage(2, 2, true, { r: 0, g: 1, b: 0, a: 1 }), 2, 2, 2, 2))
        const corner = composed.slice((3 * 4 + 3) * 4, (3 * 4 + 3) * 4 + 4).join(',')
        const origin = composed.slice(0, 4).join(',')
        const blankAsync = await ImageFactory.createBlankImageAsync(5, 5, false)
        const detail = `red pixel ${pixel}; resized ${size(resized)}, rotated ${size(rotated)}, cropped ${size(cropped)}; mirrored ${mirrored}; rendered corner ${corner}, origin ${origin}; blank async ${size(blankAsync)} ${bgra(blankAsync).slice(0, 4).join(',')}`
        const passed =
          pixel === '0,0,255,255' && size(resized) === '8x6' && size(rotated) === '3x4' && size(cropped) === '2x2' && mirrored === '255,0,0,255,0,0,255,255' &&
          corner === '0,255,0,255' && origin === '0,0,0,0' && size(blankAsync) === '5x5' && bgra(blankAsync).slice(0, 4).join(',') === '0,0,0,255'
        if (!passed) throw new Error(detail)
        return detail
      },
    },
    {
      name: 'PNG keeps every pixel through encoding and decoding, JPEG decodes to the same size, and base64 is the PNG',
      run: async () => {
        const source = ImageFactory.loadFromRawPixelData(
          { buffer: new Uint8Array([10, 20, 30, 255, 40, 50, 60, 128, 0, 0, 0, 0]).buffer, width: 3, height: 1, pixelFormat: 'BGRA' },
          false,
        )
        const png = await source.toEncodedImageDataAsync('png')
        const back = await ImageFactory.loadFromEncodedImageDataAsync(png.buffer)
        const jpg = source.toEncodedImageData('jpg', 80)
        const fromJpg = ImageFactory.loadFromEncodedImageData(jpg.buffer)
        const base64 = await source.toBase64Async('png')
        const quality = outcome(() => source.toEncodedImageData('jpg', 101))
        const heic = await outcomeAsync(async () => (await source.toEncodedImageDataAsync('heic')).buffer.byteLength)
        const detail = `PNG ${png.buffer.byteLength} bytes back as ${bgra(back).join(',')}; JPEG ${jpg.buffer.byteLength} bytes back as ${size(fromJpg)}; base64 ${base64.slice(0, 8)}...; quality 101: ${quality}; HEIC: ${heic}`
        const passed =
          bgra(back).join(',') === bgra(source).join(',') && size(fromJpg) === '3x1' && base64.startsWith('iVBORw0KGgo') && quality.includes('0 to 100') &&
          (heic.startsWith('accepted') || heic.includes('HEIC'))
        if (!passed) throw new Error(detail)
        return detail
      },
    },
    {
      name: 'raw pixels in every format become BGRA, and a buffer of the wrong size is refused',
      run: async () => {
        const one = (bytes: number[], format: 'RGBA' | 'ARGB' | 'RGB' | 'BGRX') =>
          bgra(ImageFactory.loadFromRawPixelData({ buffer: new Uint8Array(bytes).buffer, width: 1, height: 1, pixelFormat: format }, false)).join(',')
        const results = [
          one([1, 2, 3, 4], 'RGBA'),
          one([4, 1, 2, 3], 'ARGB'),
          one([1, 2, 3], 'RGB'),
          one([3, 2, 1, 9], 'BGRX'),
        ]
        const short = outcome(() => ImageFactory.loadFromRawPixelData({ buffer: new Uint8Array(3).buffer, width: 2, height: 1, pixelFormat: 'RGBA' }, false))
        const async = bgra(await ImageFactory.loadFromRawPixelDataAsync({ buffer: new Uint8Array([1, 2, 3, 4]).buffer, width: 1, height: 1, pixelFormat: 'RGBA' }, false))
        const detail = `RGBA ${results[0]}, ARGB ${results[1]}, RGB ${results[2]}, BGRX ${results[3]}; async ${async.join(',')}; short buffer: ${short}`
        const passed =
          results[0] === '3,2,1,4' && results[1] === '3,2,1,4' && results[2] === '3,2,1,255' && results[3] === '3,2,1,255' && async.join(',') === '3,2,1,4' &&
          short.includes('need 8')
        if (!passed) throw new Error(detail)
        return detail
      },
    },
    {
      name: 'images save to the temporary folder and load back; paths outside the app folders are refused, links and junctions too',
      run: async () => {
        const image = ImageFactory.createBlankImage(6, 4, true, { r: 0, g: 0, b: 1, a: 1 })
        const path = await image.saveToTemporaryFileAsync('png')
        const folder = path.slice(0, path.lastIndexOf('\\'))
        const loaded = await ImageFactory.loadFromFileAsync(path)
        await image.saveToFileAsync(`${folder}\\sub\\saved.png`, 'png')
        const saved = ImageFactory.loadFromFile(`${folder}\\sub\\saved.png`)
        const refusedReads = [
          '\\\\127.0.0.1\\c$\\Windows\\win.ini',
          '\\\\.\\NUL',
          '\\\\?\\C:\\Windows\\win.ini',
          'file:///C:/Windows/win.ini',
          'C:\\Windows\\win.ini',
          '..\\..\\..\\..\\..\\Windows\\win.ini',
          'NUL',
          'assets\\COM1.png',
          'C:image.png',
          `${path}:stream`,
          `${path}.`,
          // A junction the self-test made in the temporary folder, to a folder outside it with a file in it.
          `${folder}\\escape\\outside.png`,
        ]
        const reads = refusedReads.map((candidate) => `${candidate}: ${outcome(() => ImageFactory.loadFromFile(candidate))}`)
        // A sparse 300 MiB file the self-test made there: refused before it is read.
        const tooLarge = outcome(() => ImageFactory.loadFromFile(`${folder}\\large.bin`))
        const writes = [
          `C:\\Windows\\nitro-selftest.png: ${await outcomeAsync(() => image.saveToFileAsync('C:\\Windows\\nitro-selftest.png', 'png'))}`,
          `escape: ${await outcomeAsync(() => image.saveToFileAsync(`${folder}\\escape\\nitro-selftest.png`, 'png'))}`,
          `escape folder: ${await outcomeAsync(() => image.saveToFileAsync(`${folder}\\escape\\made\\nitro-selftest.png`, 'png'))}`,
          `folder: ${await outcomeAsync(() => image.saveToFileAsync(folder, 'png'))}`,
          `app folder: ${await outcomeAsync(() => image.saveToFileAsync('nitro-selftest.png', 'png'))}`,
          `app's executable: ${await outcomeAsync(() => image.saveToFileAsync('NitroUIExample.exe', 'png'))}`,
        ]
        const detail = `saved ${path.slice(path.lastIndexOf('\\') + 1)} and loaded ${size(loaded)}, sub folder ${size(saved)}; reads: ${reads.join('; ')}; 300 MiB file: ${tooLarge}; writes: ${writes.join('; ')}`
        const refused = (line: string) => line.includes('is refused')
        if (size(loaded) !== '6x4' || size(saved) !== '6x4' || !reads.every(refused) || !writes.every(refused) || !tooLarge.includes('268435456 are read')) throw new Error(detail)
        return detail
      },
    },
    {
      name: 'resource names are names, not paths; a bundled SVG loads through its loader at its own size',
      run: async () => {
        const names = ['..\\..\\secret', 'a/b', 'C:x', 'CON', '.hidden', '']
        const loads = names.map((name) => `${JSON.stringify(name)}: ${outcome(() => ImageFactory.loadFromResources(name))}`)
        const has = names.map((name) => ImageFactory.hasResource(name))
        const missing = outcome(() => ImageFactory.loadFromResources('nitro_image_missing'))
        const original = await logo.loadImage()
        const detail = `${loads.join('; ')}; hasResource ${has.join(',')}; missing: ${missing}; logo ${original.width.toFixed(1)}x${original.height.toFixed(1)} points; symbol: ${outcome(() => ImageFactory.loadFromSymbol('star'))}`
        const passed =
          loads.every((line) => line.includes('Invalid image resource name')) && has.every((value) => !value) && missing.includes('No bundled image') &&
          original.width > 0 && original.height > 0
        if (!passed) throw new Error(detail)
        return detail
      },
    },
    {
      name: 'decoding is bounded: huge headers, a 96-megapixel image, broken data, an ICO around a PNG larger than an icon, SVG data and a huge bundled SVG are refused or scaled, without a crash (WIC decodes what a truncated or corrupt PNG has, as ImageIO and BitmapFactory decode partial images)',
      run: async () => {
        const header = await outcomeAsync(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(await bytesOf('/image/header?w=100000&h=100000'))))
        const area = await outcomeAsync(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(await bytesOf('/image/header?w=20000&h=20000'))))
        const full = await outcomeAsync(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(await bytesOf('/image/png?w=12000&h=8000&gray&id=full'))))
        const truncated = await outcomeAsync(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(await bytesOf('/image/truncated'))))
        const corrupt = await outcomeAsync(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(await bytesOf('/image/corrupt'))))
        // An ICO around a PNG larger than an icon can be is refused from that PNG's own header, though WIC's ICO decoder
        // would decode these (8-bit RGBA PNGs; it refuses other PNGs in an ICO itself); one of 256 a side decodes.
        const icoWide = await outcomeAsync(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(await bytesOf('/image/ico?w=257&h=1&id=icoLimit'))))
        const icoTall = await outcomeAsync(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(await bytesOf('/image/ico?w=1&h=8192&id=icoLimit'))))
        const icoLargest = await outcomeAsync(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(await bytesOf('/image/ico?w=256&h=256&id=icoLimit'))))
        const garbage = outcome(() => size(ImageFactory.loadFromEncodedImageData(new Uint8Array(64).fill(7).buffer)))
        const empty = outcome(() => size(ImageFactory.loadFromEncodedImageData(new ArrayBuffer(0))))
        // SVG renders only from the app's bundled images: from data it is refused, whatever the document holds.
        const wide = outcome(() => size(ImageFactory.loadFromEncodedImageData(svg('1000000', '1000000'))))
        const entities =
          '<!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;"><!ENTITY d "&c;&c;&c;&c;&c;&c;&c;&c;&c;&c;"><!ENTITY e "&d;&d;&d;&d;&d;&d;&d;&d;&d;&d;"><!ENTITY f "&e;&e;&e;&e;&e;&e;&e;&e;&e;&e;"><!ENTITY g "&f;&f;&f;&f;&f;&f;&f;&f;&f;&f;"><!ENTITY h "&g;&g;&g;&g;&g;&g;&g;&g;&g;&g;">]>'
        const laughs = await outcomeAsync(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(svg('10', '10', '<text>&h;</text>', entities))))
        // A bundled SVG claiming 1000000 by 1000000 renders within the pixel limit.
        const bundled = await outcomeAsync(async () => {
          const raw = (await huge.loadImage()).toRawPixelData()
          return `${raw.width}x${raw.height} pixels`
        })
        const blank = outcome(() => size(ImageFactory.createBlankImage(10000, 10000, true)))
        const side = outcome(() => size(ImageFactory.createBlankImage(40000, 1, true)))
        const resize = outcome(() => size(ImageFactory.createBlankImage(2, 2, true).resize(30000, 30000)))
        // Past uint32_t: clamped before the conversion, so it is refused rather than wrapping to 100 pixels.
        const wrap = outcome(() => size(ImageFactory.createBlankImage(2, 2, true).resize(4294967396, 10)))
        const detail = `100000x100000 header: ${header}; 20000x20000 header: ${area}; 96-megapixel image: ${full}; truncated: ${truncated}; corrupt: ${corrupt}; garbage: ${garbage}; empty: ${empty}; SVG data 1000000x1000000: ${wide}; SVG data with entity expansion: ${laughs}; bundled SVG 1000000x1000000: ${bundled}; blank 10000x10000: ${blank}; blank 40000x1: ${side}; resize to 30000x30000: ${resize}; resize to 4294967396x10: ${wrap}; ICO around a 257x1 PNG: ${icoWide}; around a 1x8192 PNG: ${icoTall}; around a 256x256 PNG: ${icoLargest}`
        const pixels = /^accepted: (\d+)x(\d+) pixels$/.exec(bundled)
        const passed =
          header.includes('32768 a side') && area.includes('67108864 pixels') && full.includes('67108864 pixels') && (truncated === 'accepted: 64x64' || truncated.includes('could not be decoded')) &&
          (corrupt === 'accepted: 64x64' || corrupt.includes('could not be decoded')) &&
          garbage.includes('not an image') && empty.includes('empty') && pixels !== null && Number(pixels[1]) * Number(pixels[2]) <= 64 * 1024 * 1024 &&
          wide.includes('SVG') && wide.includes('bundled') && laughs.includes('SVG') && laughs.includes('bundled') && blank.includes('MiB') && side.includes('32768') && resize.includes('MiB') && wrap.includes('32768') &&
          icoWide.includes('PNG of 257x1') && icoWide.includes('at most 256 a side') && icoTall.includes('PNG of 1x8192') && icoTall.includes('at most 256 a side') &&
          icoLargest === 'accepted: 256x256'
        if (!passed) throw new Error(detail)
        return detail
      },
    },
    {
      name: 'EXIF orientation decodes in linear time: a 4096x3072 deflate TIFF and a 4096x3072 JPEG with orientation 6 each decode in under 5 s, turned',
      run: async () => {
        const tiff = await bytesOf('/image/tiff?w=4096&h=3072&orientation=6&id=exif')
        const jpeg = await bytesOf('/image/jpeg?w=4096&h=3072&r=200&g=40&b=40&orientation=6&id=exif')
        const fromTiff = await timed(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(tiff)), 30000)
        const fromJpeg = await timed(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(jpeg)), 30000)
        const detail = `TIFF (${tiff.byteLength} bytes): ${fromTiff.outcome} in ${fromTiff.ms} ms; JPEG (${jpeg.byteLength} bytes): ${fromJpeg.outcome} in ${fromJpeg.ms} ms`
        if (fromTiff.outcome !== 'accepted: 3072x4096' || fromJpeg.outcome !== 'accepted: 3072x4096' || fromTiff.ms >= 5000 || fromJpeg.ms >= 5000) {
          throw new Error(detail)
        }
        return detail
      },
    },
    {
      name: 'each EXIF orientation (1 to 8) turns and mirrors the pixels as the tag says, at full size and when decoded smaller; 0 and 9 are ignored, and a big-endian TIFF is read too',
      run: async () => {
        const seen: string[] = []
        let passed = true
        for (let orientation = 1; orientation <= 8; orientation++) {
          const bytes = await bytesOf(`/image/tiff?w=64&h=32&quadrants&raw&orientation=${orientation}&id=orientation`)
          const image = await ImageFactory.loadFromEncodedImageDataAsync(bytes)
          const shown = quadrants(image)
          const expected = orientedQuadrants[orientation]
          const turned = orientation >= 5
          const ok = shown === expected && size(image) === (turned ? '32x64' : '64x32')
          passed = passed && ok
          seen.push(`${orientation}: ${size(image)} ${shown}${ok ? '' : ` (expected ${expected})`}`)
        }
        // A value outside 1 to 8 is ignored (shown as stored), and a big-endian TIFF's tag is read too.
        for (const [query, label, expected, expectedSize] of [
          ['orientation=0', '0', orientedQuadrants[1], '64x32'],
          ['orientation=9', '9', orientedQuadrants[1], '64x32'],
          ['orientation=6&mm', 'big-endian 6', orientedQuadrants[6], '32x64'],
        ] as const) {
          const image = await ImageFactory.loadFromEncodedImageDataAsync(await bytesOf(`/image/tiff?w=64&h=32&quadrants&raw&${query}&id=orientation`))
          const shown = quadrants(image)
          const ok = shown === expected && size(image) === expectedSize
          passed = passed && ok
          seen.push(`${label}: ${size(image)} ${shown}${ok ? '' : ` (expected ${expected})`}`)
        }
        const detail = seen.join('; ')
        if (!passed) throw new Error(detail)
        return detail
      },
    },
    {
      name: "a JPEG's EXIF orientation is read in either byte order and after an XMP segment, and a broken EXIF segment (an offset past its end, a wrong type, a cut entry) is ignored",
      run: async () => {
        const forms = ['ii', 'mm', 'xmp', 'offset', 'type', 'cut'] as const
        const expected = { ii: '32x64', mm: '32x64', xmp: '32x64', offset: '64x32', type: '64x32', cut: '64x32' }
        const seen: string[] = []
        let passed = true
        for (const form of forms) {
          const image = await ImageFactory.loadFromEncodedImageDataAsync(await bytesOf(`/image/jpeg?w=64&h=32&r=200&orientation=6&exif=${form}&id=exifForms`))
          passed = passed && size(image) === expected[form]
          seen.push(`${form}: ${size(image)}`)
        }
        const detail = seen.join('; ')
        if (!passed) throw new Error(detail)
        return detail
      },
    },
    {
      name: 'GIF, BMP, TIFF, ICO, a 4032x3024 JPEG and a progressive JPEG decode with their pixels; WebP data is refused (bundled WebP only)',
      run: async () => {
        const decode = async (path: string) => ImageFactory.loadFromEncodedImageDataAsync(await bytesOf(path))
        const gif = await decode('/image/gif?w=33&h=17&id=formats')
        const bmp = await decode('/image/bmp?w=33&h=17&id=formats')
        const tiff = await decode('/image/tiff?w=33&h=17&quadrants&id=formats')
        const ico = await decode('/image/ico?w=48&h=48&b=255&id=formats')
        const jpeg = await decode('/image/jpeg?w=4032&h=3024&r=200&g=40&b=40&id=formats')
        const progressive = await decode('/image/jpeg?w=1000&h=600&r=40&g=200&b=40&progressive&id=formats')
        // The first pixel only: a copy of all of a 4032x3024 image's pixels as a JavaScript array would take seconds.
        const first = (image: Image) => Array.from(new Uint8Array(image.toRawPixelData().buffer, 0, 4))
        const pixel = (image: Image) => first(image).join(',')
        const near = (image: Image, b: number, g: number, r: number) => {
          const [pb = 0, pg = 0, pr = 0] = first(image)
          return Math.abs(pb - b) <= 6 && Math.abs(pg - g) <= 6 && Math.abs(pr - r) <= 6
        }
        // A WebP file's header (RIFF, its size, WEBP, a VP8L chunk): refused before any decoder is reached, whether or not
        // the WebP Image Extension is installed.
        const webpBytes = new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat([26, 0, 0, 0], [...'WEBPVP8L'].map((c) => c.charCodeAt(0)), [13, 0, 0, 0, 0x2f, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))
        const webp = outcome(() => ImageFactory.loadFromEncodedImageData(webpBytes.buffer))
        const detail = `GIF ${size(gif)} ${quadrants(gif)}; BMP ${size(bmp)} ${quadrants(bmp)}; TIFF ${size(tiff)} ${quadrants(tiff)}; ICO ${size(ico)} ${pixel(ico)}; JPEG ${size(jpeg)} ${pixel(jpeg)}; progressive JPEG ${size(progressive)} ${pixel(progressive)}; WebP data: ${webp}`
        const all = 'red green blue white'
        const passed =
          size(gif) === '33x17' && quadrants(gif) === all && size(bmp) === '33x17' && quadrants(bmp) === all && size(tiff) === '33x17' && quadrants(tiff) === all &&
          size(ico) === '48x48' && pixel(ico) === '255,0,0,255' && size(jpeg) === '4032x3024' && near(jpeg, 40, 40, 200) && size(progressive) === '1000x600' &&
          near(progressive, 40, 200, 40) &&
          webp.includes("WebP decodes only from the app's bundled images")
        if (!passed) throw new Error(detail)
        return detail
      },
    },
    {
      name: 'SVG data is refused (only bundled SVGs render): a <use> bomb, external references and a file: reference are never parsed, and nothing is fetched',
      run: async () => {
        const external = `${BASE}/image/png?w=4&h=4&id=svgext`
        let bomb = '<defs><rect id="l0" width="1" height="1"/>'
        for (let level = 1; level <= 10; level++) {
          bomb += `<g id="l${level}">${Array.from({ length: 10 }, () => `<use href="#l${level - 1}"/>`).join('')}</g>`
        }
        bomb += '</defs><use href="#l10"/>'
        const documents: Record<string, ArrayBuffer> = {
          'use bomb': svg('100', '100', bomb),
          'image href': svg('10', '10', `<image href="${external}" width="10" height="10"/>`),
          'image xlink:href': svg('10', '10', `<image xlink:href="${external}" width="10" height="10"/>`),
          'use href': svg('10', '10', `<use href="${external}#a"/>`),
          'file reference': svg('10', '10', '<image href="file:///C:/Windows/win.ini" width="10" height="10"/>'),
          'with a byte order mark and spaces': latin1(`\u00ef\u00bb\u00bf  \n${new TextDecoder().decode(svg('10', '10'))}`),
        }
        const seen: string[] = []
        let refused = true
        for (const [name, bytes] of Object.entries(documents)) {
          const sync = outcome(() => size(ImageFactory.loadFromEncodedImageData(bytes)))
          const result = await timed(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(bytes)), 5000)
          refused = refused && sync.includes('SVG') && result.outcome.includes('SVG') && result.ms < 5000
          seen.push(`${name}: ${result.outcome} (${result.ms} ms)`)
        }
        const fetched = await requests('svgext')
        const detail = `${seen.join('; ')}; the external image was fetched ${fetched} time(s)`
        if (!refused || fetched !== 0) throw new Error(detail)
        return detail
      },
    },
    {
      name: 'ImageLoader runs load once for several views while caching, and loadImage gives the original size',
      run: async () => {
        // The Images screen shows the `modes` loader in five views and the uncached one in two: wait (polling, up to 20 s)
        // until both uncached views have asked, which they do after the cached ones.
        let uncachedAsked = 0
        for (let attempt = 0; attempt < 200 && uncachedAsked < 2; attempt++) {
          uncachedAsked = await requests('uncached')
          if (uncachedAsked < 2) await sleep(100)
        }
        const before = await requests('modes')
        const original = await loaders.modes.loadImage()
        const after = await requests('modes')
        const uncached = await requests('uncached')
        const detail = `the modes image was fetched ${before} time(s) for five views, ${after} after loadImage(), which gave ${size(original)}; the uncached loader fetched ${uncached} time(s) for two views`
        if (before !== 1 || after !== 1 || size(original) !== '200x100' || uncached < 2) throw new Error(detail)
        return detail
      },
    },
  ]
}

/** Runs every check once, in order, recording each in `probeState.images.results` as it finishes. */
export function runImageChecks(loaders: ImageCheckLoaders): void {
  const images = probeState.images
  const list = checks(loaders)
  images.results = ''
  images.total = list.length
  images.done = false
  void (async () => {
    for (const check of list) {
      const started = Date.now()
      let passed = true
      let detail: string
      try {
        detail = await check.run()
      } catch (error) {
        passed = false
        detail = messageOf(error)
      }
      images.results += `${passed ? 'PASS' : 'FAIL'}\t${Date.now() - started}\t${oneLine(check.name)}\t${oneLine(detail)}\n`
    }
    images.done = true
  })()
}
