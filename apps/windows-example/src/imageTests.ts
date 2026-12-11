// Checks of Image, ImageFactory and ImageLoader on Windows, run by the native self-test (windows/native/SelfTest.cpp)
// through the Images screen, which records each result line in `probeState.images`. Remote images come from
// test-server/server.ts, on loopback only.
import { type Image, ImageFactory, type ImageLoader } from 'nitro-ui-renderer/hybrids'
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

function svg(width: string, height: string, body = '<rect width="10" height="10" fill="red"/>'): ArrayBuffer {
  const text = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`
  const bytes = new Uint8Array(text.length)
  for (let index = 0; index < text.length; index++) bytes[index] = text.charCodeAt(index)
  return bytes.buffer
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
        const writes = [
          `C:\\Windows\\nitro-selftest.png: ${await outcomeAsync(() => image.saveToFileAsync('C:\\Windows\\nitro-selftest.png', 'png'))}`,
          `escape: ${await outcomeAsync(() => image.saveToFileAsync(`${folder}\\escape\\nitro-selftest.png`, 'png'))}`,
          `escape folder: ${await outcomeAsync(() => image.saveToFileAsync(`${folder}\\escape\\made\\nitro-selftest.png`, 'png'))}`,
          `folder: ${await outcomeAsync(() => image.saveToFileAsync(folder, 'png'))}`,
          `app folder: ${await outcomeAsync(() => image.saveToFileAsync('nitro-selftest.png', 'png'))}`,
          `app's executable: ${await outcomeAsync(() => image.saveToFileAsync('NitroUIExample.exe', 'png'))}`,
        ]
        const detail = `saved ${path.slice(path.lastIndexOf('\\') + 1)} and loaded ${size(loaded)}, sub folder ${size(saved)}; reads: ${reads.join('; ')}; writes: ${writes.join('; ')}`
        const refused = (line: string) => line.includes('is refused')
        if (size(loaded) !== '6x4' || size(saved) !== '6x4' || !reads.every(refused) || !writes.every(refused)) throw new Error(detail)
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
      name: 'decoding is bounded: huge headers, a 96-megapixel image at full size, broken data and huge SVGs are refused or scaled, without a crash (WIC decodes what a truncated or corrupt PNG has, as ImageIO and BitmapFactory decode partial images)',
      run: async () => {
        const header = await outcomeAsync(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(await bytesOf('/image/header?w=100000&h=100000'))))
        const area = await outcomeAsync(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(await bytesOf('/image/header?w=20000&h=20000'))))
        const full = await outcomeAsync(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(await bytesOf('/image/png?w=12000&h=8000&gray&id=full'))))
        const truncated = await outcomeAsync(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(await bytesOf('/image/truncated'))))
        const corrupt = await outcomeAsync(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(await bytesOf('/image/corrupt'))))
        const garbage = outcome(() => size(ImageFactory.loadFromEncodedImageData(new Uint8Array(64).fill(7).buffer)))
        const empty = outcome(() => size(ImageFactory.loadFromEncodedImageData(new ArrayBuffer(0))))
        const wide = outcome(() => {
          const image = ImageFactory.loadFromEncodedImageData(svg('1000000', '1000000'))
          const raw = image.toRawPixelData()
          return `${raw.width}x${raw.height} pixels`
        })
        const entities =
          '<!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;"><!ENTITY d "&c;&c;&c;&c;&c;&c;&c;&c;&c;&c;"><!ENTITY e "&d;&d;&d;&d;&d;&d;&d;&d;&d;&d;"><!ENTITY f "&e;&e;&e;&e;&e;&e;&e;&e;&e;&e;"><!ENTITY g "&f;&f;&f;&f;&f;&f;&f;&f;&f;&f;"><!ENTITY h "&g;&g;&g;&g;&g;&g;&g;&g;&g;&g;">]>'
        const laughsText = `${entities}<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>&h;</text></svg>`
        const laughsBytes = new Uint8Array(laughsText.length)
        for (let index = 0; index < laughsText.length; index++) laughsBytes[index] = laughsText.charCodeAt(index)
        const started = Date.now()
        const laughs = await outcomeAsync(async () => size(await ImageFactory.loadFromEncodedImageDataAsync(laughsBytes.buffer)))
        const laughsTime = Date.now() - started
        const blank = outcome(() => size(ImageFactory.createBlankImage(10000, 10000, true)))
        const side = outcome(() => size(ImageFactory.createBlankImage(40000, 1, true)))
        const resize = outcome(() => size(ImageFactory.createBlankImage(2, 2, true).resize(30000, 30000)))
        const detail = `100000x100000 header: ${header}; 20000x20000 header: ${area}; 12000x8000 at full size: ${full}; truncated: ${truncated}; corrupt: ${corrupt}; garbage: ${garbage}; empty: ${empty}; SVG 1000000x1000000: ${wide}; SVG entity expansion: ${laughs} (${laughsTime} ms); blank 10000x10000: ${blank}; blank 40000x1: ${side}; resize to 30000x30000: ${resize}`
        const pixels = /^accepted: (\d+)x(\d+) pixels$/.exec(wide)
        const passed =
          header.includes('32768 a side') && area.includes('134217728 pixels') && full.includes('at full size') && (truncated === 'accepted: 64x64' || truncated.includes('could not be decoded')) &&
          (corrupt === 'accepted: 64x64' || corrupt.includes('could not be decoded')) &&
          garbage.includes('not an image') && empty.includes('empty') && pixels !== null && Number(pixels[1]) * Number(pixels[2]) <= 64 * 1024 * 1024 &&
          laughsTime < 10000 && blank.includes('MiB') && side.includes('32768') && resize.includes('MiB')
        if (!passed) throw new Error(detail)
        return detail
      },
    },
    {
      name: 'ImageLoader runs load once for several views while caching, and loadImage gives the original size',
      run: async () => {
        // The Images screen shows the `modes` loader in five views: wait for them to have asked.
        let modes = 0
        for (let attempt = 0; attempt < 50 && modes === 0; attempt++) {
          modes = await requests('modes')
          if (modes === 0) await sleep(100)
        }
        await sleep(500)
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
