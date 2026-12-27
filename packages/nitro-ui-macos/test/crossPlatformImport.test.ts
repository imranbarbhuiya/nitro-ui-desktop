import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import vm from 'node:vm'
import { bundle } from 'nitro-ui-bundler'
import { z } from 'zod'

const repoRoot = resolve(import.meta.dir, '../../..')
const tempDirs: string[] = []

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

const EvalResultSchema = z.object({
  platformOS: z.string(),
  selectWithMac: z.string(),
  selectWithoutMac: z.string(),
  dynamicSelectWithMac: z.string(),
  isDesktop: z.boolean(),
  isMac: z.boolean(),
  desktopCallError: z.string(),
  exportedSymbolsCount: z.number(),
})

type EvalResult = z.infer<typeof EvalResultSchema>

function evaluateBundleInFakeMobileRuntime(
  bundleCode: string,
  targetOS: 'ios' | 'android',
): { result: EvalResult; lookups: string[] } {
  const lookups: string[] = []

  class FakeHybridObject {}
  class FakeNitroModulesProxy {}
  const FakeCorePlatform = {
    OS: targetOS,
    select(values: Record<string, unknown>) {
      return values[targetOS]
    },
  }

  class FakePerformance {
    now() { return 0 }
    get timeOrigin() { return 0 }
  }
  class FakeTimers {
    setTimeout() { return 1 }
    clearTimeout() {}
    setInterval() { return 1 }
    clearInterval() {}
  }
  class FakeAnimationFrameScheduler {
    requestAnimationFrame() { return 1 }
    cancelAnimationFrame() {}
  }
  class FakeAppearance {
    get colorScheme() { return 'light' }
    addOnColorSchemeChangeListener() { return { remove: () => {} } }
    setColorSchemeOverride() {}
  }
  class FakeApplication {}
  const fakeMobileCoreClasses: Record<string, unknown> = {
    HybridObject: FakeHybridObject,
    NitroModulesProxy: FakeNitroModulesProxy,
    'core.Platform': FakeCorePlatform,
    'core.Performance': FakePerformance,
    'core.Logger': { log: () => {}, warn: () => {}, error: () => {}, info: () => {}, debug: () => {} },
    'core.Timers': FakeTimers,
    'core.AnimationFrameScheduler': FakeAnimationFrameScheduler,
    'renderer.Appearance': FakeAppearance,
    'renderer.Application': FakeApplication,
  }

  const fakeProxy = {
    version: '1.0.0-alpha.nightly.137.gd4793c40b8b8',
    buildType: 'debug',
    hasHybridClass(name: string) {
      return Object.prototype.hasOwnProperty.call(fakeMobileCoreClasses, name)
    },
    getHybridClass(name: string) {
      lookups.push(name)
      if (Object.prototype.hasOwnProperty.call(fakeMobileCoreClasses, name)) {
        return fakeMobileCoreClasses[name]
      }
      throw new Error(`FORBIDDEN_NATIVE_LOOKUP:${name}`)
    },
  }

  const fakeNitroLayout = new Proxy(
    {},
    {
      get(_target, prop) {
        if (typeof prop === 'string' && (prop.startsWith('NLSet') || prop.startsWith('NLGet'))) {
          return () => 0
        }
        return 0
      },
    },
  )

  const sandbox: Record<string, unknown> = {
    NitroModulesProxy: fakeProxy,
    nitroLayout: fakeNitroLayout,
    HermesInternal: {
      enqueueJob: (fn: () => void) => {
        queueMicrotask(fn)
      },
    },
    console: {
      log: () => {},
      warn: () => {},
      error: () => {},
    },
    __result: undefined,
  }
  sandbox.globalThis = sandbox

  const context = vm.createContext(sandbox)
  vm.runInContext(bundleCode, context, { filename: `bundle-${targetOS}.js` })

  const parsed = EvalResultSchema.parse(sandbox.__result)
  return { result: parsed, lookups: lookups }
}

describe('iOS and Android cross-platform import safety (A6)', () => {
  for (const targetOS of ['ios', 'android'] as const) {
    for (const mode of ['development', 'production'] as const) {
      test(`unmodified nitro-ui-bundler (${mode}) bundles nitro-ui-desktop + nitro-ui-macos for ${targetOS} without touching desktop HybridObjects`, async () => {
        // Use a temp entry inside apps/macos-example so normal node_modules resolution finds
        // both nitro-ui-desktop and nitro-ui-macos alongside nitro-ui-core, nitro-ui-renderer, and react.
        const scratchDir = await mkdtemp(join(repoRoot, 'apps/macos-example/.tmp-xplat-'))
        tempDirs.push(scratchDir)
        const entry = join(scratchDir, 'entry.tsx')
        const out = join(scratchDir, `bundle-${targetOS}-${mode}.js`)

        await writeFile(
          entry,
          [
            `import { Platform } from 'nitro-ui-macos'`,
            `import {`,
            `  isDesktopSupported,`,
            `  isMacOS,`,
            `  DesktopApp,`,
            `  DesktopWindow,`,
            `  DesktopWindowManager,`,
            `  DesktopMenu,`,
            `  DesktopTray,`,
            `  DesktopDialog,`,
            `  DesktopClipboard,`,
            `  DesktopNotifications,`,
            `  DesktopShell,`,
            `  DesktopShortcuts,`,
            `  useDesktopInteraction,`,
            `  Button,`,
            `  SegmentedControl,`,
            `  Switch,`,
            `  Checkbox,`,
            `  RadioGroup,`,
            `  Slider,`,
            `  Stepper,`,
            `  ProgressIndicator,`,
            `  PopUpButton,`,
            `  ComboBox,`,
            `  SearchField,`,
            `  DatePicker,`,
            `  ColorWell,`,
            `  SourceList,`,
            `  WindowToolbar,`,
            `} from 'nitro-ui-desktop'`,
            ``,
            `const exported = [`,
            `  DesktopApp, DesktopWindow, DesktopWindowManager, DesktopMenu, DesktopTray,`,
            `  DesktopDialog, DesktopClipboard, DesktopNotifications, DesktopShell, DesktopShortcuts,`,
            `  useDesktopInteraction, Button, SegmentedControl, Switch, Checkbox, RadioGroup,`,
            `  Slider, Stepper, ProgressIndicator, PopUpButton, ComboBox, SearchField,`,
            `  DatePicker, ColorWell, SourceList, WindowToolbar,`,
            `]`,
            ``,
            `const dynamicMap: { ios: string; android: string; macos: string } = {`,
            `  ios: 'dyn-ios',`,
            `  android: 'dyn-android',`,
            `  macos: 'dyn-macos',`,
            `}`,
            ``,
            `let desktopCallError = ''`,
            `try {`,
            `  DesktopApp.getLocale()`,
            `} catch (err) {`,
            `  desktopCallError = err instanceof Error ? err.message : String(err)`,
            `}`,
            ``,
            `globalThis.__result = {`,
            `  platformOS: Platform.OS,`,
            `  selectWithMac: Platform.select({ ios: 'val-ios', android: 'val-android', macos: 'val-macos' }),`,
            `  selectWithoutMac: Platform.select({ ios: 'only-ios', android: 'only-android' }),`,
            `  dynamicSelectWithMac: Platform.select(dynamicMap),`,
            `  isDesktop: isDesktopSupported(),`,
            `  isMac: isMacOS(),`,
            `  desktopCallError: desktopCallError,`,
            `  exportedSymbolsCount: exported.filter((item) => item !== undefined).length,`,
            `}`,
          ].join('\n'),
        )

        await bundle(entry, out, {
          platform: targetOS,
          mode: mode,
          reactCompiler: false,
        })

        const bundleCode = await readFile(out, 'utf8')
        const { result, lookups } = evaluateBundleInFakeMobileRuntime(bundleCode, targetOS)

        expect(lookups.filter((name) => name.startsWith('desktop.'))).toEqual([])
        expect(result.platformOS).toBe(targetOS)
        expect(result.selectWithMac).toBe(`val-${targetOS}`)
        expect(result.selectWithoutMac).toBe(`only-${targetOS}`)
        expect(result.dynamicSelectWithMac).toBe(`dyn-${targetOS}`)
        expect(result.isDesktop).toBe(false)
        expect(result.isMac).toBe(false)
        expect(result.desktopCallError).toContain(`not supported on platform '${targetOS}'`)
        expect(result.exportedSymbolsCount).toBe(26)
      })
    }
  }

  test('guard test fails if a top-level desktop HybridObject lookup is added', async () => {
    const scratchDir = await mkdtemp(join(repoRoot, 'apps/macos-example/.tmp-xplat-fail-'))
    tempDirs.push(scratchDir)
    const entry = join(scratchDir, 'entry-bad.tsx')
    const out = join(scratchDir, 'bundle-bad.js')

    await writeFile(
      entry,
      [
        `import { NativeDesktopApp } from '../../../packages/nitro-ui-desktop/src/specs/NativeDesktopApp.nitro'`,
        `// Simulate an accidental top-level native HybridObject touch at module init`,
        `globalThis.__touched = NativeDesktopApp`,
      ].join('\n'),
    )

    await bundle(entry, out, {
      platform: 'ios',
      mode: 'production',
      reactCompiler: false,
    })

    const bundleCode = await readFile(out, 'utf8')
    expect(() => evaluateBundleInFakeMobileRuntime(bundleCode, 'ios')).toThrow(
      'FORBIDDEN_NATIVE_LOOKUP:desktop.NativeDesktopApp',
    )
  })
})
