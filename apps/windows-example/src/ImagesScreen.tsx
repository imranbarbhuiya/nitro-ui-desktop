import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { Image, Text, View } from 'nitro-ui-renderer'
import { type Image as NativeImage, ImageFactory, ImageLoader } from 'nitro-ui-renderer/hybrids'
import logo from './assets/logo.svg'
import { runImageChecks } from './imageTests'
import { BASE, configureTestServer } from './networkTests/testServer'
import { probeActions, probeState } from './probeState'
import { useExampleTheme } from './theme'

/** A 3 by 2 blue PNG as a data URI: upstream has no URI sources, so a loader decodes the URI in JavaScript. */
const dataUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAD0lEQVR4nGNgYPgPQzAWADXeBfvilmCeAAAAAElFTkSuQmCC'

const base64Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** The bytes of a base64 `data:` URI. */
export function dataUriBytes(uri: string): ArrayBuffer {
  const text = uri.slice(uri.indexOf(',') + 1).replace(/=+$/, '')
  const bytes = new Uint8Array(Math.floor((text.length * 3) / 4))
  let bits = 0
  let value = 0
  let index = 0
  for (const character of text) {
    const digit = base64Alphabet.indexOf(character)
    if (digit < 0) throw new Error(`Not base64: ${character}`)
    value = (value << 6) | digit
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes[index++] = (value >> bits) & 0xff
    }
  }
  return bytes.buffer
}

/** Fetches an image's bytes through fetch, so it gets fetch's rules: TLS 1.2 or later, no Windows credentials, no https to http. */
async function fetchImage(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
  return response.arrayBuffer()
}

const sleep = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds))

/** An image with a small label under it that the native self-test finds it by. */
function Tagged({ tag, children }: { tag: string; children: ReactNode }) {
  const theme = useExampleTheme()
  return (
    <View layout={{ flexDirection: 'column', alignItems: 'center', gap: 2 }}>
      <View style={{ background: theme.card }} layout={{ width: 96, height: 64, justifyContent: 'center', alignItems: 'center' }}>
        {children}
      </View>
      <Text fontSize={10} color={theme.textSecondary}>
        {tag}
      </Text>
    </View>
  )
}

type Remote = {
  modes: ImageLoader
  uncached: ImageLoader
  broken: ImageLoader
  bomb: ImageLoader
  fallback: ImageLoader
  recycleA: ImageLoader
  recycleB: ImageLoader
}

/** Loaders of the test server's images: made once the self-test gave the server's port. */
function remoteLoaders(): Remote {
  const placeholder = ImageFactory.createBlankImage(16, 16, true, { r: 0.6, g: 0.6, b: 0.6, a: 1 })
  return {
    // One loader in four views: `load` runs once (allowCaching), each view decodes at its own size.
    modes: new ImageLoader(() => fetchImage(`${BASE}/image/png?w=200&h=100&r=255&id=modes`)),
    uncached: new ImageLoader(() => fetchImage(`${BASE}/image/png?w=20&h=20&g=255&id=uncached`), { allowCaching: false }),
    broken: new ImageLoader(() => fetchImage(`${BASE}/image/garbage?id=broken`)),
    // A header claiming 100000 by 100000 pixels: refused before decoding.
    bomb: new ImageLoader(() => fetchImage(`${BASE}/image/header?w=100000&h=100000&id=bomb`)),
    // A fallback is the app's: here a gray placeholder when the image is missing.
    fallback: new ImageLoader(async (): Promise<NativeImage | ArrayBuffer> => {
      try {
        return await fetchImage(`${BASE}/image/missing?id=fallback`)
      } catch {
        return placeholder
      }
    }),
    recycleA: new ImageLoader(() => fetchImage(`${BASE}/image/png?w=40&h=40&r=255&g=255&id=recycleA`)),
    recycleB: new ImageLoader(async () => {
      await sleep(1500)
      return fetchImage(`${BASE}/image/png?w=30&h=30&b=255&id=recycleB`)
    }),
  }
}

/** Images in each resize mode, tinted, with drop shadows, from an Image, a data URI and the test server, and broken ones. */
export function ImagesScreen() {
  const theme = useExampleTheme()
  const [remote, setRemote] = useState<Remote | null>(null)
  const [recycled, setRecycled] = useState(false)
  const [big, setBig] = useState<ImageLoader | null>(null)
  const objectImage = useMemo(() => ImageFactory.createBlankImage(40, 20, true, { r: 0, g: 0, b: 1, a: 1 }), [])
  const dataLoader = useMemo(() => new ImageLoader(async () => dataUriBytes(dataUri)), [])

  useEffect(() => {
    probeActions.imagesStart = (port = 0, rawHeadersPort = 0) => {
      configureTestServer(port, rawHeadersPort)
      probeState.images.shown = true
      const loaders = remoteLoaders()
      setRemote(loaders)
      runImageChecks(loaders)
    }
    // First, alone, so the self-test can measure its memory: 12000 by 8000 pixels (96 MB of gray), decoded at the view's size.
    probeActions.imagesBig = (port = 0, rawHeadersPort = 0) => {
      configureTestServer(port, rawHeadersPort)
      setBig(new ImageLoader(() => fetchImage(`${BASE}/image/png?w=12000&h=8000&gray&id=big`)))
    }
    probeActions.imagesRecycle = () => {
      setRecycled(true)
    }
    return () => {
      delete probeActions.imagesStart
      delete probeActions.imagesBig
      delete probeActions.imagesRecycle
    }
  }, [])

  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', padding: 16, gap: 10 }}>
      <View layout={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
        <Tagged tag="img:tint">
          <Image image={logo} resizeMode="contain" style={{ tintColor: '#00c000' }} layout={{ width: 90, height: 40 }} />
        </Tagged>
        <Tagged tag="img:shadow">
          <Image
            image={logo}
            resizeMode="contain"
            style={{
              filter: [
                { dropShadow: { offsetX: 2, offsetY: 3, standardDeviation: 2, color: '#00000080' } },
                { dropShadow: { offsetX: -1, offsetY: 1, standardDeviation: 0, color: '#ff000080' } },
              ],
            }}
            layout={{ width: 90, height: 40 }}
          />
        </Tagged>
        <Tagged tag="img:object">
          <Image image={objectImage} resizeMode="center" layout={{ width: 90, height: 60 }} />
        </Tagged>
        <Tagged tag="img:data">
          <Image image={dataLoader} resizeMode="stretch" layout={{ width: 30, height: 20 }} />
        </Tagged>
        {big !== null && (
          <Tagged tag="img:big">
            <Image image={big} layout={{ width: 60, height: 40 }} />
          </Tagged>
        )}
      </View>
      {remote !== null && (
        <>
          <View layout={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            <Tagged tag="img:cover">
              <Image image={remote.modes} resizeMode="cover" layout={{ width: 60, height: 60 }} />
            </Tagged>
            <Tagged tag="img:contain">
              <Image image={remote.modes} resizeMode="contain" layout={{ width: 60, height: 60 }} />
            </Tagged>
            <Tagged tag="img:center">
              <Image image={remote.modes} resizeMode="center" layout={{ width: 60, height: 60 }} />
            </Tagged>
            <Tagged tag="img:stretch">
              <Image image={remote.modes} resizeMode="stretch" layout={{ width: 60, height: 30 }} />
            </Tagged>
            <Tagged tag="img:original">
              <Image image={remote.modes} decodeSize="original" layout={{ width: 60, height: 60 }} />
            </Tagged>
          </View>
          <View layout={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            <Tagged tag="img:uncached1">
              <Image image={remote.uncached} layout={{ width: 20, height: 20 }} />
            </Tagged>
            <Tagged tag="img:uncached2">
              <Image image={remote.uncached} layout={{ width: 20, height: 20 }} />
            </Tagged>
            <Tagged tag="img:broken">
              <Image image={remote.broken} layout={{ width: 40, height: 40 }} />
            </Tagged>
            <Tagged tag="img:bomb">
              <Image image={remote.bomb} layout={{ width: 40, height: 40 }} />
            </Tagged>
            <Tagged tag="img:fallback">
              <Image image={remote.fallback} layout={{ width: 40, height: 40 }} />
            </Tagged>
            <Tagged tag="img:recycle">
              <Image image={recycled ? remote.recycleB : remote.recycleA} recyclingKey={recycled ? 'b' : 'a'} resizeMode="center" layout={{ width: 50, height: 50 }} />
            </Tagged>
          </View>
        </>
      )}
    </View>
  )
}
