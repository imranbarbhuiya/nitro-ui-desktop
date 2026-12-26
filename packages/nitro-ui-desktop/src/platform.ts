import { Platform } from 'nitro-ui-core'

function currentPlatformOS(): string {
  return Platform.OS
}

export function isDesktopSupported(): boolean {
  const os = currentPlatformOS()
  return os === 'macos' || os === 'windows'
}

export function isMacOS(): boolean {
  return currentPlatformOS() === 'macos'
}

export function assertDesktopSupported(feature: string): void {
  if (!isDesktopSupported()) {
    throw new Error(`${feature} is not supported on platform '${currentPlatformOS()}'.`)
  }
}

export function assertMacOSSupported(feature: string): void {
  if (!isMacOS()) {
    throw new Error(`${feature} is only supported on macOS (current platform: '${currentPlatformOS()}').`)
  }
}
