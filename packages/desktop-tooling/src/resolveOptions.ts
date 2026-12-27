import type { InputOptions } from 'rolldown'
import type { DesktopPlatform } from './inlinePlatform'

const extensions = ['.tsx', '.ts', '.jsx', '.js', '.json']

/**
 * How a bundle for `desktop` resolves imports, in place of the bundler's `resolveOptions`. A file with a platform suffix
 * wins over the one without: `Panel.macos.tsx`, then `Panel.desktop.tsx`, then `Panel.ios.tsx`, then `Panel.tsx`. The
 * iOS file comes before the plain one because `Platform.select` also falls back to its `ios` value on desktop. The suffix
 * counts before the extension, so `Panel.macos.ts` wins over `Panel.tsx`. Other bundles keep the bundler's own order.
 */
export function desktopResolveOptions<Desktop extends DesktopPlatform>(
  desktop: Desktop,
  platform: 'ios' | 'android' | NoInfer<Desktop> | undefined,
): NonNullable<InputOptions['resolve']> {
  let resolved: string[]
  if (platform === undefined) resolved = extensions
  else if (platform === 'android') resolved = extensions.flatMap((extension) => ['.android' + extension, extension])
  else resolved = [`.${desktop}`, '.desktop', '.ios', ''].flatMap((suffix) => extensions.map((extension) => suffix + extension))
  return {
    conditionNames: ['nitro-ui'],
    mainFields: ['module', 'main'],
    extensions: resolved,
  }
}
