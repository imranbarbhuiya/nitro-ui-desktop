import { NitroModules, type HybridObject } from 'nitro-core'

interface DemoHostClass {
  readonly prototype: HybridObject
  getListMetrics(): number[]
  getWindowSize(): number[]
  showAboutPanel(): void
  isCaptureRun(): boolean
}

export interface NativeListMetrics {
  totalItems: number
  activeCells: number
  pooledCells: number
  liveCells: number
  scrollOffsetY: number
  maxScrollOffsetY: number
  firstVisibleRow: number
  lastVisibleRow: number
}

export interface NativeWindowSize {
  width: number
  height: number
}

let cachedHost: DemoHostClass | undefined

function getHost(): DemoHostClass {
  if (cachedHost === undefined) {
    cachedHost = NitroModules.getHybridClass<DemoHostClass>('demo.Host')
  }
  return cachedHost
}

export function getNativeListMetrics(): NativeListMetrics {
  const values = getHost().getListMetrics()
  return {
    totalItems: values[0] ?? 0,
    activeCells: values[1] ?? 0,
    pooledCells: values[2] ?? 0,
    liveCells: values[3] ?? 0,
    scrollOffsetY: values[4] ?? 0,
    maxScrollOffsetY: values[5] ?? 0,
    firstVisibleRow: values[6] ?? -1,
    lastVisibleRow: values[7] ?? -1,
  }
}

export function getNativeWindowSize(): NativeWindowSize {
  const values = getHost().getWindowSize()
  return {
    width: values[0] ?? 1120,
    height: values[1] ?? 740,
  }
}

export function showNativeAboutPanel(): void {
  getHost().showAboutPanel()
}

/** Whether the app was launched to save captures (`NITRO_DEMO_CAPTURE_DIR` with the autopilot). */
export function isCaptureRun(): boolean {
  return getHost().isCaptureRun()
}
