/**
 * True when the tests run anywhere but macOS. Tests that drive macOS tools (plutil, ditto, hdiutil, sips, swift), POSIX
 * shells and signals, or the CLI's macOS-only commands, or that compare POSIX paths, skip with `test.skipIf(notMacOS)`,
 * so the workspace's tests also run on the Windows machines that build nitro-ui-windows.
 */
export const notMacOS = process.platform !== 'darwin'
