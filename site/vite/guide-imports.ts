import path from 'node:path';

import { repoRoot } from './remark-guides.ts';

import { guidesPackage } from '../src/lib/guides.ts';

import type { Plugin } from 'vite';

const guidesRoot = path.join(repoRoot, guidesPackage);
const siteImporter = path.join(import.meta.dirname, '../src/lib/collections.ts');

/**
 * The compiled guides live outside the site, so their imports (React, Fumadocs) would resolve from the package's
 * folder. Resolve them from the site instead, so there is one copy of each.
 */
export function guideImports(): Plugin {
	return {
		name: 'guide-imports',
		enforce: 'pre',
		resolveId(source, importer, options) {
			if (
				!importer?.startsWith(guidesRoot) ||
				source.startsWith('.') ||
				source.startsWith('/') ||
				source.startsWith('\0')
			) {
				return undefined;
			}
			return this.resolve(source, siteImporter, { ...options, skipSelf: true });
		},
	};
}
