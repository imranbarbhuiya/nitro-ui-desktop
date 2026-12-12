import {
  devServerMarkerPath as desktopDevServerMarkerPath,
  isDesktopDevServer,
  writeDevServerMarker as writeDesktopDevServerMarker,
} from '#tooling/devServerMarker'

/** Written by `start` while its dev server runs, so `run` can tell it from an upstream `nitro-ui start` server. */
export function devServerMarkerPath(root: string): string {
  return desktopDevServerMarkerPath(root, 'macos')
}

/** Records that this process serves macOS bundles on `port`. Returns a function that removes the record. */
export function writeDevServerMarker(root: string, port: number): Promise<() => void> {
  return writeDesktopDevServerMarker(root, 'macos', port)
}

/**
 * Whether the dev server at `serverURL` is this app's `nitro-ui-macos start`. `undefined` when the server runs on
 * another host, where there is no record to check.
 */
export function isMacOSDevServer(root: string, serverURL: string): Promise<boolean | undefined> {
  return isDesktopDevServer(root, 'macos', serverURL)
}
