import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { rolldown } from 'rolldown'
import { rendererIOSModules } from '#tooling/inlinePlatform'
import { packageDirectory } from '#tooling/packageDirectory'
import { runCapture } from '#tooling/run'
import { inlinePlatform } from '../src/inlinePlatform'
import { packageRoot } from '../src/packageDirectory'

async function bundleAndEval(options: {
  source: string
  platform: 'ios' | 'android'
}): Promise<{ code: string; value: unknown }> {
  const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-platform-test-'))
  try {
    const coreDir = join(dir, 'node_modules/nitro-ui-core/src')
    const macosDir = join(dir, 'node_modules/nitro-ui-macos/src')
    await mkdir(coreDir, { recursive: true })
    await mkdir(macosDir, { recursive: true })

    await writeFile(
      join(dir, 'node_modules/nitro-ui-core/package.json'),
      JSON.stringify({ name: 'nitro-ui-core', type: 'module', exports: { '.': './src/index.ts' } }),
    )
    await writeFile(join(coreDir, 'index.ts'), "export { Platform } from './Platform'\n")
    await writeFile(
      join(coreDir, 'Platform.ts'),
      `export const Platform = {
  OS: 'ios',
  select(values: { ios: unknown; android: unknown }) {
    return values.ios
  },
}
`,
    )

    await writeFile(
      join(dir, 'node_modules/nitro-ui-macos/package.json'),
      JSON.stringify({ name: 'nitro-ui-macos', type: 'module', exports: { '.': './src/index.ts' } }),
    )
    await writeFile(
      join(macosDir, 'index.ts'),
      `import { Platform as CorePlatform } from 'nitro-ui-core'
export const Platform = {
  get OS() { return CorePlatform.OS },
  select(values: { ios: unknown; android: unknown; macos?: unknown }) {
    if (CorePlatform.OS === 'macos') {
      return values.macos !== undefined ? values.macos : values.ios
    }
    return CorePlatform.select(values)
  },
}
`,
    )

    const entry = join(dir, 'entry.ts')
    await writeFile(entry, options.source)

    const build = await rolldown({
      input: entry,
      plugins: [inlinePlatform(options.platform)],
      platform: 'neutral',
    })
    const generated = await build.generate({ format: 'iife', name: 'TestBundle' })
    await build.close()
    const code = generated.output[0]?.code
    if (code === undefined) throw new Error('Rolldown produced no output chunk')
    const evaluator = new Function(`${code}\nreturn TestBundle;`)
    const value: unknown = evaluator()
    return { code: code, value: value }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

describe('inlinePlatform (macOS)', () => {
  // `Platform` reads as iOS in the whole module, so a new read there has to be checked against the macOS renderer.
  test('the reconciler host config reads Platform only to dispose deleted Image views', async () => {
    const path = join(packageDirectory('nitro-ui-renderer', [packageRoot()]), 'src/NitroRendererHostConfig.ts')
    expect(rendererIOSModules.some((pattern) => pattern.test(path))).toBe(true)

    const lines = (await readFile(path, 'utf8')).split('\n').map((line) => line.trim())
    const matching = (pattern: RegExp) => lines.filter((line) => pattern.test(line))

    // `Platform` is imported under its own name and nothing else comes from nitro-ui-core: an alias or a namespace
    // import would read it without the name showing up below.
    expect(matching(/nitro-ui-core/)).toEqual(['import { Platform } from "nitro-ui-core";'])
    // The import and one read. A second read, a destructuring or a copy of `Platform` adds a line.
    expect(matching(/\bPlatform\b/)).toEqual([
      'import { Platform } from "nitro-ui-core";',
      'const disposesImageViews = Platform.OS === "ios";',
    ])
    // What the read turns on: tracking Image views, and disposing them when React deletes them.
    expect(matching(/\bdisposesImageViews\b/)).toEqual([
      'const disposesImageViews = Platform.OS === "ios";',
      'if (disposesImageViews && type === "Image") {',
      'if (disposesImageViews && disposedViews.has(instance)) return;',
    ])
  })

  test('widget packages read Platform as iOS, where they check for WidgetKit and SwiftUI', () => {
    const isIOS = (path: string) => rendererIOSModules.some((pattern) => pattern.test(path))
    expect(isIOS('/app/node_modules/nitro-ui-widgets/src/index.ts')).toBe(true)
    expect(isIOS('/app/node_modules/nitro-ui-swiftui/src/components.ts')).toBe(true)
    expect(isIOS('/app/widgets/steps.widget.tsx')).toBe(false)
    expect(isIOS('/app/node_modules/nitro-ui-core/src/index.ts')).toBe(false)
  })

  test('inlines Platform.OS and Platform.select with macOS preference and iOS fallback', async () => {
    const { code, value } = await bundleAndEval({
      platform: 'ios',
      source: `
import { Platform } from 'nitro-ui-core'
import { Platform as MacPlatform } from 'nitro-ui-macos'

export const osFromCore = Platform.OS
export const osFromMac = MacPlatform.OS
export const explicitMac = MacPlatform.select({ ios: 'ios-only', android: 'android-only', macos: 'macos-win' })
export const fallbackToIos = Platform.select({ ios: 'ios-fallback', android: 'android-branch' })
`,
    })

    expect(value).toEqual({
      osFromCore: 'macos',
      osFromMac: 'macos',
      explicitMac: 'macos-win',
      fallbackToIos: 'ios-fallback',
    })
    expect(code).not.toContain('android-only')
    expect(code).not.toContain('android-branch')
    expect(code).not.toContain('ios-only')
  })

  test('replaces runtime nitro-ui-core Platform module for non-inlined dynamic accesses', async () => {
    const { value } = await bundleAndEval({
      platform: 'ios',
      source: `
import { Platform } from 'nitro-ui-core'
import { Platform as MacPlatform } from 'nitro-ui-macos'

const coreRef = Platform
const macRef = MacPlatform
const onlyMobile = { ios: 'from-ios', android: 'from-android' }
const withMac = { ios: 'from-ios', android: 'from-android', macos: 'from-macos' }
const withFalsyMac = { ios: 99, android: 88, macos: 0 }

export const dynamicCoreOS = coreRef.OS
export const dynamicMacOS = macRef.OS
export const dynamicFallback = coreRef.select(onlyMobile)
export const dynamicMacMatch = coreRef.select(withMac)
export const dynamicFalsyMac = coreRef.select(withFalsyMac)
export const dynamicViaMacPkg = macRef.select(onlyMobile)
`,
    })

    expect(value).toEqual({
      dynamicCoreOS: 'macos',
      dynamicMacOS: 'macos',
      dynamicFallback: 'from-ios',
      dynamicMacMatch: 'from-macos',
      dynamicFalsyMac: 0,
      dynamicViaMacPkg: 'from-ios',
    })
  })

  test('leaves shadowed Platform variables untouched', async () => {
    const { value } = await bundleAndEval({
      platform: 'ios',
      source: `
import { Platform } from 'nitro-ui-core'

function check(Platform: { OS: string }) {
  return Platform.OS
}

export const actual = Platform.OS
export const shadowed = check({ OS: 'custom' })
`,
    })

    expect(value).toEqual({ actual: 'macos', shadowed: 'custom' })
  })

  test('keeps android platform behavior unchanged', async () => {
    const { code, value } = await bundleAndEval({
      platform: 'android',
      source: `
import { Platform } from 'nitro-ui-core'

export const os = Platform.OS
export const selected = Platform.select({ ios: 'ios-val', android: 'android-val' })
`,
    })

    expect(value).toEqual({ os: 'android', selected: 'android-val' })
    expect(code).not.toContain('ios-val')
  })

  test('rejects Platform.OS inside Platform.select and nested Platform.select calls', async () => {
    await expect(
      bundleAndEval({
        platform: 'ios',
        source: `
import { Platform } from 'nitro-ui-core'
export const bad = Platform.select({ ios: Platform.OS, android: 'a' })
`,
      }),
    ).rejects.toThrow("Platform.OS can't be used inside Platform.select")

    await expect(
      bundleAndEval({
        platform: 'ios',
        source: `
import { Platform } from 'nitro-ui-core'
export const bad = Platform.select({ ios: Platform.select({ ios: 1, android: 2 }), android: 3 })
`,
      }),
    ).rejects.toThrow("Platform.select calls can't be nested")
  })

  test('leaves a syntax error to Rolldown, which reports where it is', async () => {
    const error: unknown = await bundleAndEval({
      platform: 'ios',
      source: `import { Platform } from 'nitro-ui-core'
export const os = Platform.OS
export const broken = (
`,
    }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(Error)
    // Rolldown's own parse error names the file and line; the plugin's would not.
    expect(String(error)).toMatch(/entry\.ts:3:/)
  })

  test('Bun --preload plugin intercepts unmodified nitro-ui-bundler inlinePlatform', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-preload-test-'))
    try {
      const bundlerDir = packageDirectory('nitro-ui-bundler', [packageRoot()])
      const coreDir = packageDirectory('nitro-ui-core', [packageRoot()])
      const { symlink } = await import('node:fs/promises')
      await mkdir(join(dir, 'node_modules'), { recursive: true })
      await symlink(coreDir, join(dir, 'node_modules/nitro-ui-core'))
      const preloadPath = resolve(import.meta.dir, '../src/preload.ts')
      const entry = join(dir, 'app.ts')
      const outFile = join(dir, 'bundle.js')
      await writeFile(
        entry,
        `import { Platform } from 'nitro-ui-core'
const ref = Platform
export const staticOS = Platform.OS
export const dynamicOS = ref.OS
export const selected = Platform.select({ ios: 'ios-ok', android: 'android-no' })
`,
      )
      const script = join(dir, 'run.ts')
      await writeFile(
        script,
        `import { bundle } from ${JSON.stringify(join(bundlerDir, 'src/bundle.ts'))}
await bundle(${JSON.stringify(entry)}, ${JSON.stringify(outFile)}, { mode: 'development', platform: 'ios', reactCompiler: false })
`,
      )

      const result = await runCapture(
        [process.execPath, '--preload', preloadPath, script],
        {
          cwd: packageRoot(),
          env: {
            ...process.env,
            NITRO_UI_MACOS_BUNDLER_DIRECTORY: bundlerDir,
          },
        },
      )
      if (result.exitCode !== 0) {
        throw new Error(`preload subprocess failed (${result.exitCode}):\n${result.stdout}\n${result.stderr}`)
      }
      const bundled = await Bun.file(outFile).text()
      // Simulate the native host where core.Platform.OS returns 'ios' (needed by the dev server protocol).
      const evaluator = new Function(
        `const prev = globalThis.NitroModulesProxy
globalThis.NitroModulesProxy = {
  getHybridClass(name) {
    if (name === 'core.Platform') return { OS: 'ios' }
    return {}
  },
}
try {
${bundled}
return NitroExample
} finally {
  if (prev === undefined) delete globalThis.NitroModulesProxy
  else globalThis.NitroModulesProxy = prev
}`,
      )
      const evaluated: unknown = evaluator()
      expect(evaluated).toEqual({
        staticOS: 'macos',
        dynamicOS: 'macos',
        selected: 'ios-ok',
      })
      expect(bundled).not.toContain('android-no')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
