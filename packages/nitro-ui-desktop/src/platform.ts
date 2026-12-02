import { Platform } from 'nitro-ui-core'

export function isDesktopSupported(): boolean {
  return Platform.OS === 'macos'
}

export function isMacOS(): boolean {
  return Platform.OS === 'macos'
}

export function assertDesktopSupported(feature: string): void {
  if (!isDesktopSupported()) {
    throw new Error(`${feature} is not supported on platform '${Platform.OS}'.`)
  }
}

export function assertMacOSSupported(feature: string): void {
  if (!isMacOS()) {
    throw new Error(`${feature} is only supported on macOS (current platform: '${Platform.OS}').`)
  }
}
