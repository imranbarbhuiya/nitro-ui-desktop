import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { run, runLines, runQuiet, toolName } from '#tooling/run'
import { showNothing, withoutLines } from '#tooling/toolOutput'
import { prepareSummary } from '../src/prepare'
import {
  actoolOutput,
  binaryEditOutput,
  codesignOutput,
  compilerDiagnostics,
  hdiutilOutput,
  staplerOutput,
  widgetBundlerOutput,
} from '../src/toolOutput'
import { notMacOS } from './macosOnly'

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

  test('the widget bundler hides only the JSX runtime conflict', () => {
    const conflict = '[CONFIGURATION_FIELD_CONFLICT] compilerOptions.jsxImportSource is overridden'
    expect(widgetBundlerOutput(`${conflict}\n`)).toBe('')
    expect(widgetBundlerOutput(`${conflict}\n[UNRESOLVED_IMPORT] x\n`)).toBe('[UNRESOLVED_IMPORT] x')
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

describe('swift build output', () => {
  const esc = '\u001B'
  const output = [
    'Building for production...',
    '[Planning deferred tasks]',
    '[23 / 31]',
    'In file included from /pkg/Sources/C/c.c:1:',
    `${esc}[1m/pkg/Sources/C/include/c.h:2:47: ${esc}[0m${esc}[0;1;35mwarning: ${esc}[0mimplicit conversion loses integer precision`,
    '    2 | static inline uint32_t f(uint64_t v) { return v; }',
    '      |                                        ~~~~~~ ^',
    '1 warning generated.',
    '/pkg/Gen.h:4348:77: warning: pointer is missing a nullability type specifier',
    '/pkg/Gen.h:4348:77: note: insert \'_Nullable\' if the pointer may be null',
    '[196 / 244] NitroUINetworking',
    'error: SwiftCompile normal arm64 failed with a nonzero exit code. Command line:     cd /private/tmp',
    '    ',
    `/pkg/Sources/A/main.swift:4:14: ${esc}[1;31merror: ${esc}[1;39mcannot convert value of type 'String' to specified type 'Int'${esc}[0;0m`,
    `${esc}[0;36m4 |${esc}[0;0m let y: Int = "s"`,
    `  ${esc}[0;36m|${esc}[0;0m              \`- error: cannot convert value of type 'String' to specified type 'Int'`,
    '',
    `/pkg/Sources/A/main.swift:4:14: error: cannot convert value of type 'String' to specified type 'Int'`,
    '4 | let y: Int = "s"',
    `  |              \`- error: cannot convert value of type 'String' to specified type 'Int'`,
    'Failed frontend command:',
    '/usr/bin/swift-frontend -frontend -emit-module /pkg/Sources/A/main.swift',
    '[#SendableClosureCaptures]: <https://docs.swift.org/compiler/documentation/diagnostics/sendable-closure-captures>',
    'Undefined symbols for architecture arm64:',
    '  "_g", referenced from:',
    'ld: symbol(s) not found for architecture arm64',
    'clang: error: linker command failed with exit code 1 (use -v to see invocation)',
    'error: Build failed',
  ].join('\n')

  test('keeps each diagnostic with its include chain, snippet, and notes, once', () => {
    expect(compilerDiagnostics(output)).toEqual([
      {
        severity: 'warning',
        file: '/pkg/Sources/C/include/c.h',
        text: [
          'In file included from /pkg/Sources/C/c.c:1:',
          '/pkg/Sources/C/include/c.h:2:47: warning: implicit conversion loses integer precision',
          '    2 | static inline uint32_t f(uint64_t v) { return v; }',
          '      |                                        ~~~~~~ ^',
        ].join('\n'),
      },
      {
        severity: 'warning',
        file: '/pkg/Gen.h',
        text: [
          '/pkg/Gen.h:4348:77: warning: pointer is missing a nullability type specifier',
          "/pkg/Gen.h:4348:77: note: insert '_Nullable' if the pointer may be null",
        ].join('\n'),
      },
      {
        severity: 'error',
        file: '/pkg/Sources/A/main.swift',
        text: [
          "/pkg/Sources/A/main.swift:4:14: error: cannot convert value of type 'String' to specified type 'Int'",
          '4 | let y: Int = "s"',
          "  |              `- error: cannot convert value of type 'String' to specified type 'Int'",
        ].join('\n'),
      },
      {
        severity: 'error',
        file: undefined,
        text: ['Undefined symbols for architecture arm64:', '  "_g", referenced from:', 'ld: symbol(s) not found for architecture arm64'].join('\n'),
      },
      {
        severity: 'error',
        file: undefined,
        text: 'clang: error: linker command failed with exit code 1 (use -v to see invocation)',
      },
    ])
  })

  test('drops terminal link markers around diagnostic group names', () => {
    const line = `/pkg/A.swift:1:29: warning: never used [#${esc}]8;;https://docs.swift.org/x${esc}\\NoUsage${esc}]8;;${esc}\\]`
    expect(compilerDiagnostics(line)[0]?.text).toBe('/pkg/A.swift:1:29: warning: never used [#NoUsage]')
  })

  test.skipIf(notMacOS)('runLines reports each line as it arrives and returns the whole output', async () => {
    const seen: string[] = []
    const result = await runLines(['/bin/sh', '-c', 'printf "a\\nb"; printf "c\\n" >&2; exit 3'], {
      cwd: tmpdir(),
      onLine: (line) => seen.push(line),
    })
    expect(result.status).toBe(3)
    expect(seen.toSorted()).toEqual(['a', 'b', 'c'])
    expect(result.output.split('\n').toSorted()).toEqual(['a', 'b', 'c'])
  })
})
