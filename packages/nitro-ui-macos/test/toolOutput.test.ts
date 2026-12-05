import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { prepareSummary } from '../src/prepare'
import { run, runQuiet, toolName } from '../src/run'
import {
  actoolOutput,
  binaryEditOutput,
  codesignOutput,
  hdiutilOutput,
  showNothing,
  staplerOutput,
  withoutLines,
} from '../src/toolOutput'

describe('tool output filters', () => {
  test('actool drops the compilation results and keeps warnings', () => {
    const success = '/* com.apple.actool.compilation-results */\n/tmp/App.app/Contents/Resources/Assets.car\n\n'
    expect(actoolOutput(success)).toBe('')

    const withWarnings = [
      '/* com.apple.actool.document.warnings */',
      '/tmp/Images.xcassets:./x.imageset/[universal]: warning: The file "nope.png" for the image set "x" does not exist.',
      '/* com.apple.actool.notices */',
      '/tmp/Images.xcassets: warning: Failed to read file attributes',
      '    Failure Reason: No such file or directory',
      '/* com.apple.actool.compilation-results */',
      '/tmp/App.app/Contents/Resources/Assets.car',
      '',
    ].join('\n')
    expect(actoolOutput(withWarnings)).toBe(
      [
        '/tmp/Images.xcassets:./x.imageset/[universal]: warning: The file "nope.png" for the image set "x" does not exist.',
        '/tmp/Images.xcassets: warning: Failed to read file attributes',
        '    Failure Reason: No such file or directory',
      ].join('\n'),
    )
  })

  test('codesign hides only the re-sign notice', () => {
    expect(codesignOutput('/tmp/My App.app: replacing existing signature\n')).toBe('')
    expect(codesignOutput('/tmp/My App.app: replacing existing signature\n/tmp/My App.app: resource fork, Finder information, or similar detritus not allowed\n')).toBe(
      '/tmp/My App.app: resource fork, Finder information, or similar detritus not allowed',
    )
  })

  test('vtool and strip hide only the signature invalidation warnings', () => {
    const vtool = '/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/vtool warning: code signature will be invalid for /tmp/App.app/Contents/MacOS/App\n'
    expect(binaryEditOutput(vtool)).toBe('')
    const strip = '/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/strip: warning: changes being made to the file will invalidate the code signature in: /tmp/App.app/Contents/MacOS/App\n'
    expect(binaryEditOutput(strip)).toBe('')
    expect(binaryEditOutput(`${vtool}vtool error: unknown platform\n`)).toBe('vtool error: unknown platform')
  })

  test('hdiutil and stapler hide their success lines', () => {
    expect(hdiutilOutput('created: /tmp/MyApp-1.0.0.dmg\n')).toBe('')
    const deprecated = "created: /tmp/MyApp-1.0.0.dmghdiutil: WARNING: 'hdiutil create -volname -format ...' is deprecated. Please use 'diskutil image create from/blank --volumeName --format ...' instead.\n"
    expect(hdiutilOutput(deprecated)).toBe('')
    expect(hdiutilOutput('created: /tmp/MyApp.dmghdiutil: create failed - No space left on device\n')).toBe('hdiutil: create failed - No space left on device')
    expect(staplerOutput('Processing: /tmp/MyApp-1.0.0.dmg\nThe staple and validate action worked!\n')).toBe('')
    expect(staplerOutput('Processing: /tmp/MyApp.dmg\nCloudKit query for MyApp.dmg failed\n')).toBe('CloudKit query for MyApp.dmg failed')
  })

  test('withoutLines keeps unknown lines and drops blank ones', () => {
    expect(withoutLines(/^noise$/)('noise\n\nkeep me\n')).toBe('keep me')
    expect(showNothing('/tmp/out.png\n')).toBe('')
  })
})

describe('quiet tool runs', () => {
  const log = spyOn(console, 'log').mockImplementation(() => {})
  const error = spyOn(console, 'error').mockImplementation(() => {})
  afterEach(() => {
    log.mockClear()
    error.mockClear()
  })
  afterAll(() => {
    log.mockRestore()
    error.mockRestore()
  })

  const printed = (spy: typeof log): string => spy.mock.calls.map((call) => call.join(' ')).join('\n')

  test('success prints only what the filter keeps', async () => {
    await runQuiet(['sh', '-c', 'echo "/tmp/App.app: replacing existing signature"; echo "kept" >&2'], {
      cwd: tmpdir(),
      filter: withoutLines(/replacing existing signature/),
    })
    expect(printed(log)).toBe('kept')
    expect(error).not.toHaveBeenCalled()
  })

  test('success with nothing left prints nothing', async () => {
    await runQuiet(['sh', '-c', 'echo noise'], { cwd: tmpdir(), filter: withoutLines(/noise/) })
    expect(log).not.toHaveBeenCalled()
  })

  test('verbose prints the command and everything', async () => {
    await runQuiet(['sh', '-c', 'echo noise'], { cwd: tmpdir(), verbose: true, filter: withoutLines(/noise/) })
    expect(printed(log)).toBe("$ sh -c echo noise\nnoise")
  })

  test('failure prints the full output, including filtered lines, and names the tool', async () => {
    const command = ['sh', '-c', 'echo noise; echo "real problem" >&2; exit 3']
    await expect(runQuiet(command, { cwd: tmpdir(), filter: withoutLines(/noise/) })).rejects.toThrow(
      'sh exited with status 3: sh -c echo noise; echo "real problem" >&2; exit 3',
    )
    expect(printed(error)).toContain('noise')
    expect(printed(error)).toContain('real problem')
  })

  test('streamed runs use the same failure wording', async () => {
    await expect(run(['sh', '-c', 'exit 2'], { cwd: tmpdir() })).rejects.toThrow('sh exited with status 2')
  })

  test('xcrun tools are named after the tool', () => {
    expect(toolName(['xcrun', 'actool', '--compile', 'out'])).toBe('actool')
    expect(toolName(['xcrun', '--sdk', 'macosx', 'actool'])).toBe('xcrun')
    expect(toolName(['codesign', '--force'])).toBe('codesign')
  })
})

describe('messages', () => {
  test('prepare summary matches nitro-ui prepare and mentions skipped modules only when there are any', () => {
    expect(prepareSummary('MyApp', 2, 0)).toBe('Prepared MyApp for macOS: resolved framework sources and 2 app modules.')
    expect(prepareSummary('MyApp', 2, 1)).toBe(
      "Prepared MyApp for macOS: resolved framework sources and 2 app modules. Skipped 1 that don't support macOS (see the warnings above).",
    )
  })
})
