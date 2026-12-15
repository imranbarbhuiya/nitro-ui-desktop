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

/** Promises of decodes the self-test leaves running across a reload or the exit (`imagesInFlight`). */
const inFlight: Promise<unknown>[] = []

/** A gate the recycling check opens (`imagesRecycleRelease`): the second image's loader waits for it. */
let releaseRecycle: () => void = () => {}
let recycleGate = new Promise<void>((resolve) => {
  releaseRecycle = resolve
})

// Decodes left running for the reload or the exit (whichever screen is shown): each needs much of the decode memory
// budget, so they run one at a time and most are still waiting when the runtime goes.
probeActions.imagesInFlight = (port = 0, rawHeadersPort = 0) => {
  configureTestServer(port, rawHeadersPort)
  for (let index = 0; index < 4; index++) {
    const loader = new ImageLoader(() => fetchImage(`${BASE}/image/jpeg?w=8192&h=8192&progressive&r=90&g=90&b=90&id=inflight`))
    inFlight.push(loader.loadImage())
  }
  // And one through ImageFactory, which the teardown abandons as well.
  inFlight.push(
    fetchImage(`${BASE}/image/jpeg?w=8192&h=8192&progressive&r=90&g=90&b=90&id=inflight`)
      .then((bytes) => ImageFactory.loadFromEncodedImageDataAsync(bytes))
      .catch(() => undefined),
  )
}

// ImageFactory decodes only (no ImageLoader), left waiting for memory for the reload: the teardown must abandon them in
// an app that never used an ImageLoader too.
probeActions.imagesFactoryInFlight = (port = 0, rawHeadersPort = 0) => {
  configureTestServer(port, rawHeadersPort)
  inFlight.push(
    fetchImage(`${BASE}/image/jpeg?w=8192&h=8192&progressive&r=90&g=90&b=90&id=factoryInFlight`).then((bytes) => {
      for (let index = 0; index < 3; index++) inFlight.push(ImageFactory.loadFromEncodedImageDataAsync(bytes).catch(() => undefined))
    }),
  )
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The images `imagesAheadDecode` decodes ahead of the queue: 3000x2000 (24 MiB) and 1024x1024 (4 MiB). */
let aheadImages: [ArrayBuffer, ArrayBuffer] | undefined

// Three large ImageFactory decodes queued for memory (one decoding, two waiting), and the images to decode ahead of them
// fetched: `probeState.images.ahead` says `ready`.
probeActions.imagesAheadQueue = (port = 0, rawHeadersPort = 0) => {
  configureTestServer(port, rawHeadersPort)
  probeState.images.ahead = ''
  Promise.all([
    fetchImage(`${BASE}/image/jpeg?w=8192&h=8192&progressive&r=90&g=90&b=90&id=inflight`),
    fetchImage(`${BASE}/image/png?w=3000&h=2000&id=ahead`),
    fetchImage(`${BASE}/image/png?w=1024&h=1024&id=ahead`),
  ])
    .then(([large, medium, small]) => {
      for (let index = 0; index < 3; index++) inFlight.push(ImageFactory.loadFromEncodedImageDataAsync(large).catch(() => undefined))
      aheadImages = [medium, small]
      probeState.images.ahead = 'ready'
    })
    .catch((error: unknown) => {
      probeState.images.ahead = `error: ${errorText(error)}`
    })
}

// With those queued: a synchronous decode, which holds the UI thread, and a small one on the pool go as soon as they fit
// instead of waiting for every queued large decode to have its turn.
probeActions.imagesAheadDecode = () => {
  probeState.images.ahead = 'decoding'
  const images = aheadImages
  if (!images) {
    probeState.images.ahead = 'error: nothing fetched'
    return
  }
  const started = Date.now()
  let sync: NativeImage
  try {
    sync = ImageFactory.loadFromEncodedImageData(images[0])
  } catch (error) {
    probeState.images.ahead = `error: ${errorText(error)}`
    return
  }
  const syncMs = Date.now() - started
  ImageFactory.loadFromEncodedImageDataAsync(images[1]).then(
    (pooled) => {
      probeState.images.ahead = `synchronous ${sync.width}x${sync.height} in ${syncMs} ms; pool ${pooled.width}x${pooled.height} in ${Date.now() - started - syncMs} ms`
    },
    (error: unknown) => {
      probeState.images.ahead = `error: ${errorText(error)}`
    },
  )
}

/** The app's temporary image folder, found by saving an image there (`imagesLinkedPrepare`). */
let temporaryFolder = ''

probeActions.imagesLinkedPrepare = () => {
  probeState.images.linked = ''
  ImageFactory.createBlankImage(2, 2, true, { r: 0, g: 0, b: 1, a: 1 })
    .saveToTemporaryFileAsync('png')
    .then(
      (path) => {
        temporaryFolder = path.slice(0, path.lastIndexOf('\\'))
        probeState.images.linked = 'ready'
      },
      (error: unknown) => {
        probeState.images.linked = `error: ${errorText(error)}`
      },
    )
}

// With a junction where the temporary folder (or the folder above it) was: a read and a save through it.
probeActions.imagesLinkedProbe = () => {
  probeState.images.linked = ''
  let read: string
  try {
    ImageFactory.loadFromFile(`${temporaryFolder}\\outside.png`)
    read = 'read'
  } catch (error) {
    read = errorText(error)
  }
  ImageFactory.createBlankImage(2, 2, true, { r: 0, g: 0, b: 1, a: 1 })
    .saveToFileAsync(`${temporaryFolder}\\linked-save.png`, 'png')
    .then(
      () => 'saved',
      (error: unknown) => errorText(error),
    )
    .then((save) => {
      probeState.images.linked = `read: ${read}; save: ${save}`
    })
}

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
  bigTint: ImageLoader
  exif: ImageLoader
  twins: ImageLoader
}

/** Loaders of images too large to decode, and of four that each need much of the decode memory budget. */
type Heavy = Record<string, ImageLoader>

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
      await recycleGate
      return fetchImage(`${BASE}/image/png?w=30&h=30&b=255&id=recycleB`)
    }),
    // Over 512 by 512 at its original size: tinted on the thread pool.
    bigTint: new ImageLoader(() => fetchImage(`${BASE}/image/png?w=800&h=600&r=255&id=bigTint`)),
    // 64 by 32, turned to 32 by 64 by its orientation.
    exif: new ImageLoader(() => fetchImage(`${BASE}/image/tiff?w=64&h=32&quadrants&raw&orientation=6&id=exifView`)),
    twins: new ImageLoader(() => fetchImage(`${BASE}/image/png?w=50&h=50&r=255&id=twins`)),
  }
}

/**
 The images of the memory checks: `variant` 0 the refused ones and four progressive JPEGs; 1 four baseline JPEGs with a
 scan per component; 2 four progressive JPEGs with a stray byte before their frame header. Each JPEG needs about 384 MiB
 while it decodes (its coefficients), so the four take turns in the 1 GiB budget.
 */
function heavyLoaders(variant: number): Heavy {
  const loader = (path: string) => new ImageLoader(() => fetchImage(`${BASE}${path}`))
  const four = (prefix: string, query: string) =>
    Object.fromEntries([1, 2, 3, 4].map((index) => [`${prefix}${index}`, loader(`/image/jpeg?w=8192&h=8192&${query}&r=90&g=90&b=90&id=${prefix}${index}`)]))
  if (variant === 1) return four('sep', 'separate')
  if (variant === 2) return four('stray', 'progressive&stray')
  return {
    // An ICO around a PNG that claims 11585 by 11585 16-bit pixels: refused from the PNG's header, as the PNG alone is.
    icoDeep: loader('/image/icodeep?w=11585&h=11585&id=icoDeep'),
    // 11585 by 11585 by 8 bytes: about 1 GiB in the decoder, about 1 MB on the wire.
    deep11585: loader('/image/deep?w=11585&h=11585&interlaced&id=deep11585'),
    jpeg16384: loader('/image/jpeg?w=16384&h=8192&progressive&r=90&g=90&b=90&id=jpeg16384'),
    // Within the pixel limit, but 512 MiB in its own pixel format.
    deep8192: loader('/image/deep?w=8192&h=8192&interlaced&id=deep8192'),
    prog1: loader('/image/jpeg?w=8192&h=8192&progressive&r=90&g=90&b=90&id=prog1'),
    prog2: loader('/image/jpeg?w=8192&h=8192&progressive&r=90&g=90&b=90&id=prog2'),
    prog3: loader('/image/jpeg?w=8192&h=8192&progressive&r=90&g=90&b=90&id=prog3'),
    prog4: loader('/image/jpeg?w=8192&h=8192&progressive&r=90&g=90&b=90&id=prog4'),
  }
}

/** Images in each resize mode, tinted, with drop shadows, from an Image, a data URI and the test server, and broken ones. */
export function ImagesScreen() {
  const theme = useExampleTheme()
  const [remote, setRemote] = useState<Remote | null>(null)
  const [recycled, setRecycled] = useState(false)
  // An Image object's view that React deletes while the screen is on a hidden tab (the reconciler disposes it).
  const [disposable, setDisposable] = useState(true)
  const [big, setBig] = useState<ImageLoader | null>(null)
  const [heavy, setHeavy] = useState<Heavy | null>(null)
  const [twins, setTwins] = useState(false)
  const [oversized, setOversized] = useState<{ wide: NativeImage; large: NativeImage } | null>(null)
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
    // First, alone, so the self-test can measure its memory: 9000 by 6000 pixels (54 MB of gray), decoded at the view's size.
    probeActions.imagesBig = (port = 0, rawHeadersPort = 0) => {
      configureTestServer(port, rawHeadersPort)
      setBig(new ImageLoader(() => fetchImage(`${BASE}/image/png?w=9000&h=6000&gray&id=big`)))
    }
    probeActions.imagesRecycle = () => {
      setRecycled(true)
    }
    probeActions.imagesRemoveDisposable = () => {
      setDisposable(false)
    }
    probeActions.imagesRecycleRelease = () => {
      releaseRecycle()
    }
    probeActions.imagesHeavy = (variant = 0) => {
      setHeavy(heavyLoaders(variant))
    }
    probeActions.imagesHeavyDone = () => {
      setHeavy(null)
    }
    probeActions.imagesTwins = () => {
      setTwins(true)
    }
    // Wider than Direct3D's largest texture, and 8192 by 8192 at its own size.
    probeActions.imagesOversized = () => {
      setOversized({
        wide: ImageFactory.createBlankImage(32768, 1, true, { r: 0, g: 0.5, b: 1, a: 1 }),
        large: ImageFactory.createBlankImage(8192, 8192, true, { r: 1, g: 0.5, b: 0, a: 1 }),
      })
    }
    probeActions.imagesOversizedDone = () => {
      setOversized(null)
    }
    return () => {
      delete probeActions.imagesStart
      delete probeActions.imagesBig
      delete probeActions.imagesRecycle
      delete probeActions.imagesRemoveDisposable
      delete probeActions.imagesRecycleRelease
      delete probeActions.imagesHeavy
      delete probeActions.imagesHeavyDone
      delete probeActions.imagesTwins
      delete probeActions.imagesOversized
      delete probeActions.imagesOversizedDone
      // A gate for the next time the screen is shown.
      recycleGate = new Promise<void>((resolve) => {
        releaseRecycle = resolve
      })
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
        <Tagged tag="img:dispose">{disposable && <Image image={objectImage} resizeMode="center" layout={{ width: 90, height: 60 }} />}</Tagged>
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
          <View layout={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            <Tagged tag="img:bigTint">
              <Image image={remote.bigTint} decodeSize="original" style={{ tintColor: '#00c000' }} layout={{ width: 60, height: 45 }} />
            </Tagged>
            <Tagged tag="img:exif">
              <Image image={remote.exif} layout={{ width: 40, height: 40 }} />
            </Tagged>
            {twins && (
              <>
                <Tagged tag="img:twin1">
                  <Image image={remote.twins} layout={{ width: 30, height: 30 }} />
                </Tagged>
                <Tagged tag="img:twin2">
                  <Image image={remote.twins} layout={{ width: 30, height: 30 }} />
                </Tagged>
              </>
            )}
          </View>
          {heavy !== null && (
            <View layout={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
              {(Object.keys(heavy) as (keyof Heavy)[]).map((key) => (
                <Tagged key={key} tag={`img:${key}`}>
                  <Image image={heavy[key]} layout={{ width: 40, height: 40 }} />
                </Tagged>
              ))}
            </View>
          )}
        </>
      )}
      {oversized !== null && (
        // At the screen's top left, above the rest: on screen whatever the window's size and scale.
        <View style={{ background: theme.canvas }} layout={{ position: 'absolute', top: 0, left: 0, flexDirection: 'row', gap: 10, padding: 16 }}>
          <Tagged tag="img:wide">
            <Image image={oversized.wide} resizeMode="stretch" layout={{ width: 90, height: 20 }} />
          </Tagged>
          <Tagged tag="img:large">
            <Image image={oversized.large} resizeMode="center" layout={{ width: 90, height: 60 }} />
          </Tagged>
        </View>
      )}
    </View>
  )
}
