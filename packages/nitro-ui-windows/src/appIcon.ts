import { readFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { displayPath, isMissingFile } from '#tooling/files'
import { decodePng, encodePng, type Pixels, resizeSquare } from './png'

/** The sizes Windows asks for from 100% to 200% scale, and the one Explorer scales for its large views. */
const ICON_SIZES = [16, 20, 24, 32, 40, 48, 64, 256]

export interface AppIcon {
  /** An .ico file for the executable. */
  ico: Buffer
  /** The picture at `size` pixels, as a PNG for the MSIX. Undefined for an .ico, which only the executable uses. */
  logo?: (size: number) => Buffer
}

/** Packs square PNGs into an .ico file. */
export function icoFile(images: readonly { size: number; png: Uint8Array }[]): Buffer {
  const header = Buffer.alloc(6 + images.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  for (const [index, { size, png }] of images.entries()) {
    const entry = 6 + index * 16
    header[entry] = size % 256 // 0 stands for 256
    header[entry + 1] = size % 256
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(png.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += png.length
  }
  return Buffer.concat([header, ...images.map(({ png }) => png)])
}

/** Reads `icon` from windows/config.json: a square .png of 256 pixels or more, or an .ico. */
export async function readAppIcon(root: string, icon: string): Promise<AppIcon> {
  const path = resolve(root, icon)
  const kind = extname(path).toLowerCase()
  if (kind !== '.png' && kind !== '.ico') throw new Error(`Unsupported icon format "${icon}". Provide a .png or an .ico.`)
  let file: Buffer
  try {
    file = await readFile(path)
  } catch (error) {
    if (isMissingFile(error)) throw new Error(`The icon in windows/config.json doesn't exist: ${displayPath(path)}`)
    throw error
  }
  if (kind === '.ico') {
    if (file.length < 22 || file.readUInt32LE(0) !== 0x10000 || file.readUInt16LE(4) === 0) throw new Error(`${displayPath(path)} is not an .ico file.`)
    return { ico: file }
  }
  let image: Pixels
  try {
    image = decodePng(file)
  } catch (error) {
    throw new Error(`Can't read the icon ${displayPath(path)}: ${error instanceof Error ? error.message : String(error)}.`)
  }
  if (image.width !== image.height || image.width < 256) {
    throw new Error(`The icon ${displayPath(path)} is ${image.width}×${image.height}. Provide a square one of at least 256×256.`)
  }
  const logo = (size: number) => encodePng(resizeSquare(image, size))
  return { ico: icoFile(ICON_SIZES.map((size) => ({ size: size, png: logo(size) }))), logo: logo }
}
