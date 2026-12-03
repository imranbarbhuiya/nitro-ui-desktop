import { Platform as CorePlatform } from 'nitro-ui-core'

export type PlatformOS = 'ios' | 'android' | 'macos'

export interface MacOSPlatform {
  /** The platform the app runs on. Replaced with `'macos'` in macOS bundles. */
  readonly OS: PlatformOS
  /**
   * Returns the value for the current platform.
   * On macOS, returns `macos` when provided and falls back to `ios` otherwise.
   */
  select<IOS, Android>(values: { ios: IOS; android: Android }): IOS | Android
  select<IOS, Android, MacOS>(values: { ios: IOS; android: Android; macos: MacOS }): IOS | Android | MacOS
  select<IOS, Android, MacOS>(values: { ios: IOS; android: Android; macos?: MacOS }): IOS | Android | MacOS
}

function readCoreOS(): PlatformOS {
  const value: string = CorePlatform.OS
  if (value === 'macos') return 'macos'
  if (value === 'android') return 'android'
  return 'ios'
}

function selectPlatform<IOS, Android>(values: { ios: IOS; android: Android }): IOS | Android
function selectPlatform<IOS, Android, MacOS>(values: { ios: IOS; android: Android; macos: MacOS }): IOS | Android | MacOS
function selectPlatform<IOS, Android, MacOS>(values: { ios: IOS; android: Android; macos?: MacOS }): IOS | Android | MacOS
function selectPlatform<IOS, Android, MacOS>(values: { ios: IOS; android: Android; macos?: MacOS }): IOS | Android | MacOS {
  const os = readCoreOS()
  if (os === 'macos') {
    if (values.macos !== undefined) {
      return values.macos
    }
    return values.ios
  }
  return CorePlatform.select(values)
}

export const Platform: MacOSPlatform = {
  get OS(): PlatformOS {
    return readCoreOS()
  },
  select: selectPlatform,
}
