import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCapture } from '#tooling/run'
import { widgetBuildVersion, widgetDataLocation, widgetEntitlements, widgetInfoPlist } from '../src/build'
import { findWidgetFiles, readWidgetDeclaration, type WidgetDeclaration } from '#tooling/widgetSource'
import { checkUniqueWidgets, prepareWidgets, widgetsSwiftSource } from '../src/widgets'
import { notMacOS } from './macosOnly'

const steps: WidgetDeclaration = { kind: 'steps', displayName: 'Steps', description: 'Steps today.', families: ['small'] }

function widgetSource(options: string): string {
  return `import { defineWidget, Text } from 'nitro-ui-widgets'\nexport default defineWidget<{ n: number }>({ ${options} })\n`
}

const metadata = "kind: 'steps', displayName: 'Steps', description: 'Steps today.', families: ['small']"

describe('widget declarations', () => {
  test('reads the metadata without running the file, and leaves the rest alone', () => {
    const source = `import { native } from 'only-loads-in-an-app'
export default (defineWidget<{ n: number }>({
  'kind': 'steps',
  displayName: 'Steps',
  description: 'Steps today.',
  families: ['small', 'accessoryInline'] as const,
  background: '#102030',
  placeholder: { n: native() },
  timeline() { throw new Error('ran') },
  render: (data) => <Text>{data.n}</Text>,
}) satisfies unknown)
`
    expect(readWidgetDeclaration(source, 'steps.widget.tsx')).toEqual({ ...steps, families: ['small', 'accessoryInline'], background: '#102030' })
  })

  test('says which file is wrong and how to fix it', () => {
    const read = (source: string) => () => readWidgetDeclaration(source, 'steps.widget.tsx')
    expect(read('export const widget = 1')).toThrow('steps.widget.tsx must use `export default defineWidget({ ... })`')
    expect(read('export default other({})')).toThrow('must use `export default defineWidget({ ... })`')
    expect(read(widgetSource(`...shared, ${metadata}`))).toThrow('without spreads or computed names')
    expect(read(widgetSource(metadata.replace("'Steps'", 'title')))).toThrow('write `displayName` as a literal')
    expect(read(widgetSource(metadata.replace("['small']", '[size]')))).toThrow('write `families` as a literal')
    expect(read(widgetSource(metadata.replace("['small']", '[]')))).toThrow('families:')
    expect(read(widgetSource(metadata.replace("['small']", "['huge']")))).toThrow('families.0:')
    expect(read(widgetSource(metadata.replace("'steps'", "'../steps'")))).toThrow('kind may only contain')
    expect(read(widgetSource("kind: 'steps'"))).toThrow('displayName:')
  })

  test('refuses kinds that would collide', () => {
    expect(() => checkUniqueWidgets([steps, { ...steps, kind: 'other' }])).not.toThrow()
    expect(() => checkUniqueWidgets([steps, steps])).toThrow('Two widgets use the kind "steps"')
    expect(() => checkUniqueWidgets([{ ...steps, kind: 'daily-steps' }, { ...steps, kind: 'daily.steps' }])).toThrow('both become DailyStepsWidget in Swift')
  })
})

describe('widget Swift source', () => {
  test('declares only the families macOS shows, and escapes text', () => {
    const swift = widgetsSwiftSource([{ ...steps, displayName: 'My "Steps" \\(x)', families: ['small', 'extraLarge', 'accessoryCircular'], background: '#fff' }], false)
    expect(swift).toContain('families: [.systemSmall] + extraLargeFamily,')
    expect(swift).toContain('displayName: "My \\"Steps\\" \\\\(x)"')
    expect(swift).toContain('background: "#fff"')
    expect(swift).not.toContain('accessory')
    expect(swift).not.toContain('Networking')
  })

  test('starts networking only when widgets use it', () => {
    const swift = widgetsSwiftSource([steps, { ...steps, kind: '2nd' }], true)
    expect(swift).toContain('import NitroUIRuntimeNetworking')
    expect(swift).toContain('.networking]')
    expect(swift).toContain('    StepsWidget()\n    Widget2nd()\n')
  })
})

describe('widget extension files', () => {
  const app = { name: 'A & B', bundleId: 'com.example.app', version: '1.2.3', minimumMacOS: '13.0' }

  async function parsed(plist: string): Promise<unknown> {
    const directory = await mkdtemp(join(tmpdir(), 'nitro-widget-plist-'))
    try {
      await writeFile(join(directory, 'file.plist'), plist)
      const result = await runCapture(['plutil', '-convert', 'json', '-o', '-', 'file.plist'], { cwd: directory })
      return JSON.parse(result.stdout)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }

  test('uses the App Group only in signed builds', () => {
    const group = { bundleId: 'com.example.app', appGroup: 'TEAM.com.example' }
    const directory = { key: 'NitroUIWidgetData', value: 'Library/Application Support/com.example.app/NitroWidgets' } as const
    expect(widgetDataLocation(group, true)).toEqual({ key: 'NitroUIAppGroup', value: 'TEAM.com.example' })
    expect(widgetDataLocation(group, false)).toEqual(directory)
    expect(widgetDataLocation({ bundleId: 'com.example.app' }, true)).toEqual(directory)
  })

  test('a local build gets a new version when the widgets change, and a signed build keeps the build number', () => {
    const version = widgetBuildVersion('7', [steps], false)
    expect(version).toMatch(/^7\.\d{1,6}$/)
    expect(widgetBuildVersion('7', [steps], false)).toBe(version)
    expect(widgetBuildVersion('7', [steps, { ...steps, kind: 'other' }], false)).not.toBe(version)
    expect(widgetBuildVersion('1.2.3', [steps], false)).toMatch(/^1\.2\.\d{1,6}$/)
    expect(widgetBuildVersion('1.2.3', [steps], true)).toBe('1.2.3')
  })

  test.skipIf(notMacOS)('the Info.plist has what macOS needs to register the extension', async () => {
    expect(await parsed(widgetInfoPlist(app, widgetDataLocation(app, false), '7.42'))).toMatchObject({
      CFBundleDisplayName: 'A & B',
      CFBundleIdentifier: 'com.example.app.widgets',
      CFBundlePackageType: 'XPC!',
      CFBundleSupportedPlatforms: ['MacOSX'],
      CFBundleVersion: '7.42',
      LSMinimumSystemVersion: '13.0',
      NitroUIWidgetData: 'Library/Application Support/com.example.app/NitroWidgets',
      NSExtension: { NSExtensionPointIdentifier: 'com.apple.widgetkit-extension' },
    })
  })

  test.skipIf(notMacOS)('the sandbox opens only the shared data, and the network only when used', async () => {
    expect(await parsed(widgetEntitlements(widgetDataLocation(app, false), false))).toEqual({
      'com.apple.security.app-sandbox': true,
      'com.apple.security.temporary-exception.files.home-relative-path.read-only': ['/Library/Application Support/com.example.app/NitroWidgets/'],
    })
    expect(await parsed(widgetEntitlements({ key: 'NitroUIAppGroup', value: 'TEAM.com.example' }, true))).toEqual({
      'com.apple.security.app-sandbox': true,
      'com.apple.security.network.client': true,
      'com.apple.security.application-groups': ['TEAM.com.example'],
    })
  })
})

describe('prepareWidgets', () => {
  let root = ''
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  async function app(files: Record<string, string>): Promise<Parameters<typeof prepareWidgets>[0]> {
    root = await realpath(await mkdtemp(join(tmpdir(), 'nitro-widgets-')))
    for (const [path, contents] of Object.entries(files)) {
      await mkdir(join(root, path, '..'), { recursive: true })
      await writeFile(join(root, path), contents)
    }
    return { root: root, config: { widgets: 'widgets', bundlerPlugins: [] }, modules: [], networkingDirectory: root }
  }

  test('an app without widgets gets no extension, and loses the files of an earlier one', async () => {
    const options = await app({ 'src/index.tsx': '', '.nitro/macos/widgets/index.ts': '' })
    expect(await prepareWidgets(options)).toBeUndefined()
    await expect(readFile(join(root, '.nitro/macos/widgets/index.ts'))).rejects.toThrow('ENOENT')
  })

  test('finds widget files in subdirectories, in a stable order', async () => {
    await app({ 'widgets/b.widget.tsx': '', 'widgets/a/c.widget.tsx': '', 'widgets/shared.tsx': '' })
    expect(await findWidgetFiles(root, 'widgets')).toEqual([join(root, 'widgets/a/c.widget.tsx'), join(root, 'widgets/b.widget.tsx')])
  })

  test('skips Lock Screen widgets with a warning', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const options = await app({ 'widgets/steps.widget.tsx': widgetSource(metadata.replace('small', 'accessoryInline')) })
      expect(await prepareWidgets(options)).toBeUndefined()
      expect(warn.mock.calls.flat().join('\n')).toContain('Skipping widget "steps"')
    } finally {
      warn.mockRestore()
    }
  })

  test('asks for nitro-ui-widgets when the app has widgets without it', async () => {
    await expect(prepareWidgets(await app({ 'widgets/steps.widget.tsx': widgetSource(metadata) }))).rejects.toThrow('bun add nitro-ui-widgets')
  })
})
