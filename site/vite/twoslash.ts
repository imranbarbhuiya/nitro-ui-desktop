import { existsSync } from 'node:fs';
import path from 'node:path';

import { rehypeCodeDefaultOptions } from 'fumadocs-core/mdx-plugins';
import { transformerTwoslash } from 'fumadocs-twoslash';

import { repoRoot } from './remark-guides.ts';

import type { RehypeCodeOptions } from 'fumadocs-core/mdx-plugins';

/**
 * Code blocks are checked from the desktop package, so `nitro-ui-desktop` resolves to its source and `react`,
 * `nitro-ui-renderer` and `nitro-ui-macos` to the versions it's built against. Needs the repository's workspace
 * installed (`bun install` at the root).
 */
const packageDir = path.join(repoRoot, 'packages/nitro-ui-desktop');
const packageName = 'nitro-ui-desktop';

/** A block that imports a package is a whole module. Blocks without imports are fragments of one, left as they are. */
const importsPackage = /^import .* from '[^.'][^']*'$/m;
const packageImports = /^import .* from '([^.'][^']*)'$/gm;

/**
 * Whether every package a block imports is installed, so its types can resolve. Samples for tools the workspace
 * doesn't use, like an end-to-end test runner, are shown without hovers rather than warned about on every build.
 */
function importsInstalledPackages(code: string) {
	return [...code.matchAll(packageImports)].every(([, specifier]) => {
		const segments = specifier.split('/');
		const name = specifier.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0];
		return (
			name === packageName || [packageDir, repoRoot].some((dir) => existsSync(path.join(dir, 'node_modules', name)))
		);
	});
}

/**
 * Hover types for the guides' code samples. A sample that doesn't compile is shown without them, and the build
 * prints why, so a broken sample shows up in the build log rather than as a wrong type in a popup.
 */
export function rehypeCodeOptions(): RehypeCodeOptions {
	// Without the workspace every sample would fail to resolve its imports and lose its hovers without notice.
	if (!existsSync(path.join(packageDir, 'node_modules'))) {
		throw new Error(
			'The docs check code samples against packages/nitro-ui-desktop: run `bun install` at the repository root first.',
		);
	}
	return {
		...rehypeCodeDefaultOptions,
		// The `-default` GitHub themes reach 4.5:1 on the code block backgrounds, except the light comment grey (4.1:1).
		themes: { light: 'github-light-default', dark: 'github-dark-default' },
		colorReplacements: { 'github-light-default': { '#6e7781': '#59636e' } },
		transformers: [
			...(rehypeCodeDefaultOptions.transformers ?? []),
			transformerTwoslash({
				filter: (lang, code) =>
					(lang === 'ts' || lang === 'tsx') && importsPackage.test(code) && importsInstalledPackages(code),
				twoslashOptions: {
					cwd: packageDir,
					compilerOptions: {
						target: 'es2022',
						module: 'preserve',
						moduleResolution: 'bundler',
						jsx: 'react-jsx',
						strict: true,
						skipLibCheck: true,
						types: [],
					},
				},
				onTwoslashError: (error, code) => {
					const message = error instanceof Error ? error.message : String(error);
					// Twoslash lists each compiler error as `[2304] index.ts:70 - Cannot find name 'win'.`
					const errors = [...message.matchAll(/^\[\d+\] \S+ - (.+)$/gm)].map((match) => match[1]);
					console.warn(
						`[twoslash] no type hovers for the sample with "${importsPackage.exec(code)?.[0]}": ${errors.join(' ') || message}`,
					);
				},
			}),
		],
	};
}
