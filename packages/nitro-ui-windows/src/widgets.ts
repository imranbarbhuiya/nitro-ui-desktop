import { readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { packageDirectory } from '#tooling/packageDirectory'
import { widgetsEntryPath, widgetWorkerCommand, writeWidgetsEntry } from '#tooling/widgetBundle'
import { findWidgetFiles, readWidgetDeclaration, type WidgetDeclaration, type WidgetFamily } from '#tooling/widgetSource'
import type { ResolvedWindowsConfig } from './config'
import type { WindowsModule } from './modules'
import { resolutionRoots } from './packageDirectory'

/** The Widgets Board's sizes. It has no extra large one, and the accessory families are for the Lock Screen and Apple Watch. */
const boardSizes: ReadonlySet<WidgetFamily> = new Set(['small', 'medium', 'large'])

/** The argument Windows starts the app with to serve its widgets, without a window. */
export const WIDGET_PROVIDER_ARGUMENT = '-NitroUIWidgetProvider'

/** The argument that makes the app draw its widgets into a directory as `<kind>-<size>-<theme>.png` and exit. */
export const WIDGET_PREVIEW_ARGUMENT = '-NitroUIWidgetPreview'

/** The widgets the Widgets Board can show, each with only the families it has a size for. Warns about the ones it drops. */
export function boardWidgets(declarations: readonly WidgetDeclaration[]): WidgetDeclaration[] {
  const kinds = new Set<string>()
  const widgets: WidgetDeclaration[] = []
  for (const declaration of declarations) {
    if (kinds.has(declaration.kind)) throw new Error(`Two widgets use the kind "${declaration.kind}". Each kind must be unique.`)
    kinds.add(declaration.kind)
    const families = declaration.families.filter((family) => boardSizes.has(family))
    if (families.length === 0) {
      console.warn(`[nitro-ui-windows] Skipping widget "${declaration.kind}": Windows shows only the small, medium and large families.`)
      continue
    }
    widgets.push({ ...declaration, families: families })
  }
  return widgets
}

function widgetsStage(stageRoot: string): string {
  return join(stageRoot, 'widgets')
}

/** Reads the app's widgets and writes the entry their bundle starts from. Empty for an app without widgets. */
export async function prepareWidgets(options: {
  root: string
  stageRoot: string
  config: Pick<ResolvedWindowsConfig, 'widgets' | 'scheme'>
  modules: readonly Pick<WindowsModule, 'packageName'>[]
}): Promise<WidgetDeclaration[]> {
  const { root, config } = options
  const files = await findWidgetFiles(root, config.widgets)
  const read = await Promise.all(files.map(async (file) => ({ file: file, declaration: readWidgetDeclaration(await readFile(file, 'utf8'), file) })))
  const declarations = boardWidgets(read.map((widget) => widget.declaration))
  const stage = widgetsStage(options.stageRoot)
  if (declarations.length === 0) {
    await rm(stage, { recursive: true, force: true })
    return []
  }
  if (options.modules.some((module) => module.packageName === 'nitro-ui-widgets') === false) {
    throw new Error('The app has *.widget.tsx files but does not link nitro-ui-widgets. Run `bun add nitro-ui-widgets`, and leave it out of nativeModules.exclude in windows/config.json.')
  }
  const kinds = new Set(declarations.map((declaration) => declaration.kind))
  const shown = read.filter((widget) => kinds.has(widget.declaration.kind)).map((widget) => widget.file)
  await writeWidgetsEntry({ stage: stage, files: shown, scheme: config.scheme, generator: 'nitro-ui-windows' })
  return declarations
}

/** The widget bundle's file name next to the executable: JavaScript in Debug, Hermes bytecode in Release. */
export function widgetBundleName(release: boolean): string {
  return release ? 'widgets.hbc' : 'widgets.js'
}

/** The command that bundles the widgets `prepareWidgets` found into `output`. */
export function bundleWidgetsCommand(options: {
  root: string
  stageRoot: string
  config: Pick<ResolvedWindowsConfig, 'bundlerPlugins'>
  release: boolean
  output: string
  envFile?: string
}): string[] {
  return widgetWorkerCommand({
    root: options.root,
    bundler: packageDirectory('nitro-ui-bundler', resolutionRoots(options.root)),
    preload: resolve(import.meta.dir, 'preload.ts'),
    entry: widgetsEntryPath(widgetsStage(options.stageRoot)),
    plugins: options.config.bundlerPlugins,
    envFile: options.envFile,
  }, { output: options.output, release: options.release })
}
