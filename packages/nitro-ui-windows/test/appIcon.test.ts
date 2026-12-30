import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { icoFile, readAppIcon } from '../src/appIcon'
import { decodePng, encodePng, type Pixels, resizeSquare } from '../src/png'

const directory = await mkdtemp(join(tmpdir(), 'nitro-icon-'))
afterAll(() => rm(directory, { recursive: true }))

/** A `size` square: the left half opaque red, the right half transparent green. */
function halves(size: number): Pixels {
  const data = new Uint8Array(size * size * 4)
  for (let i = 0; i < size * size; i++) data.set(i % size < size / 2 ? [255, 0, 0, 255] : [0, 255, 0, 0], i * 4)
  return { width: size, height: size, data: data }
}

const pixelAt = (image: Pixels, x: number, y: number) => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x + 1) * 4)]

/** `encodePng(image)` with its header's byte at `offset` set and its rows replaced. Decoding skips the checksums. */
function patched(image: Pixels, header: Record<number, number>, rows: Uint8Array, extra: Buffer = Buffer.alloc(0)): Buffer {
  const png = encodePng(image)
  for (const [offset, value] of Object.entries(header)) png[Number(offset)] = value
  const body = deflateSync(rows)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(body.length)
  return Buffer.concat([png.subarray(0, 33), extra, length, Buffer.from('IDAT'), body, Buffer.alloc(4)])
}

describe('decodePng', () => {
  test('reads back what encodePng wrote', () => {
    const image = halves(8)
    expect(decodePng(encodePng(image))).toEqual(image)
  })

  test('undoes every row filter', () => {
    // Gray, 3 pixels wide: each row below filters 10 20 30 / 11 22 33 / 12 24 36 / 13 26 39 / 14 28 42.
    const rows = [[0, 10, 20, 30], [1, 11, 11, 11], [2, 1, 2, 3], [3, 7, 8, 8], [4, 1, 2, 3]]
    const png = patched({ width: 3, height: 5, data: new Uint8Array(60) }, { 25: 0 }, new Uint8Array(rows.flat()))
    const image = decodePng(png)
    const gray = Array.from({ length: 5 }, (_, y) => [0, 1, 2].map((x) => pixelAt(image, x, y)[0]))
    expect(gray).toEqual([[10, 20, 30], [11, 22, 33], [12, 24, 36], [13, 26, 39], [14, 28, 42]])
    expect(pixelAt(image, 0, 0)).toEqual([10, 10, 10, 255])
  })

  test('reads a palette with transparent entries', () => {
    const chunk = (type: string, body: number[]) => Buffer.concat([Buffer.from([0, 0, 0, body.length]), Buffer.from(type), Buffer.from(body), Buffer.alloc(4)])
    const palette = Buffer.concat([chunk('PLTE', [1, 2, 3, 4, 5, 6]), chunk('tRNS', [128])])
    const image = decodePng(patched({ width: 2, height: 1, data: new Uint8Array(8) }, { 25: 3 }, new Uint8Array([0, 0, 1]), palette))
    expect([...image.data]).toEqual([1, 2, 3, 128, 4, 5, 6, 255])
  })

  test('makes the transparent color of a gray or RGB picture transparent', () => {
    // Two bytes a sample in tRNS, whatever the picture's depth.
    const transparent = (samples: number[]) =>
      Buffer.concat([Buffer.from([0, 0, 0, samples.length * 2]), Buffer.from('tRNS'), Buffer.from(samples.flatMap((sample) => [sample >> 8, sample & 0xff])), Buffer.alloc(4)])
    const decode = (header: Record<number, number>, row: number[], samples: number[]) =>
      [...decodePng(patched({ width: 2, height: 1, data: new Uint8Array(8) }, header, new Uint8Array([0, ...row]), transparent(samples))).data]
    expect(decode({ 25: 2 }, [255, 0, 255, 255, 0, 254], [255, 0, 255])).toEqual([255, 0, 255, 0, 255, 0, 254, 255])
    expect(decode({ 25: 0 }, [7, 8], [7])).toEqual([7, 7, 7, 0, 8, 8, 8, 255])
    // 16 bits: a sample that differs only in its low byte is another color.
    expect(decode({ 24: 16, 25: 0 }, [7, 1, 7, 2], [0x0701])).toEqual([7, 7, 7, 0, 7, 7, 7, 255])
  })

  test('says what it cannot read', () => {
    const image = halves(2)
    expect(() => decodePng(Buffer.from('GIF89a'))).toThrow('not a PNG')
    expect(() => decodePng(patched(image, { 28: 1 }, new Uint8Array(18)))).toThrow('interlaced')
    expect(() => decodePng(patched(image, { 24: 4, 25: 3 }, new Uint8Array(4)))).toThrow('4 bits a channel')
    expect(() => decodePng(patched(image, {}, new Uint8Array(9)))).toThrow('cut short')
  })
})

test('resizeSquare keeps colors at the edge of transparent areas', () => {
  // 6 to 2 pixels: exact halves. 8 to 4 to 1: one pixel, half covered by red.
  expect(pixelAt(resizeSquare(halves(6), 2), 0, 0)).toEqual([255, 0, 0, 255])
  expect(pixelAt(resizeSquare(halves(6), 2), 1, 1)).toEqual([0, 0, 0, 0])
  expect(pixelAt(resizeSquare(halves(8), 1), 0, 0)).toEqual([255, 0, 0, 128])
})

test('icoFile lists each picture with its size and place', () => {
  const ico = icoFile([{ size: 16, png: Buffer.from('small') }, { size: 256, png: Buffer.from('large!') }])
  expect([...ico.subarray(0, 6)]).toEqual([0, 0, 1, 0, 2, 0])
  expect([ico[6], ico[22]]).toEqual([16, 0])
  expect(ico.toString('ascii', ico.readUInt32LE(18), ico.readUInt32LE(18) + ico.readUInt32LE(14))).toBe('small')
  expect(ico.toString('ascii', ico.readUInt32LE(34), ico.readUInt32LE(34) + ico.readUInt32LE(30))).toBe('large!')
})

describe('readAppIcon', () => {
  const save = async (name: string, contents: Uint8Array) => {
    await writeFile(join(directory, name), contents)
    return name
  }

  test('makes an .ico and MSIX logos from a PNG', async () => {
    const icon = await readAppIcon(directory, await save('icon.png', encodePng(halves(256))))
    expect(icon.ico.readUInt16LE(4)).toBe(8)
    const logo = decodePng(icon.logo?.(44) ?? Buffer.alloc(0))
    expect([logo.width, logo.height, pixelAt(logo, 0, 0)]).toEqual([44, 44, [255, 0, 0, 255]])
  })

  test('takes an .ico as it is', async () => {
    const ico = icoFile([{ size: 32, png: encodePng(halves(32)) }])
    expect(await readAppIcon(directory, await save('icon.ico', ico))).toEqual({ ico: ico })
  })

  test('refuses other files, missing ones and pictures of the wrong shape', async () => {
    await expect(readAppIcon(directory, 'icon.svg')).rejects.toThrow('Provide a .png or an .ico')
    await expect(readAppIcon(directory, 'none.png')).rejects.toThrow("doesn't exist")
    await expect(readAppIcon(directory, await save('small.png', encodePng(halves(64))))).rejects.toThrow('64×64')
    await expect(readAppIcon(directory, await save('fake.ico', encodePng(halves(2))))).rejects.toThrow('not an .ico file')
  })
})
