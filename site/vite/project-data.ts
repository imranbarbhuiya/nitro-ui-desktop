import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { render } from 'takumi-js';
import { image } from 'takumi-js/helpers';

import { repoRoot } from './remark-guides.ts';

import { guidesPackage } from '../src/lib/guides.ts';

import type { Plugin } from 'vite';

const moduleId = 'virtual:project-data';
const resolvedId = `\0${moduleId}`;

const benchRepository = 'imranbarbhuiya/nitro-ui-desktop-bench';
const benchReadme = `https://raw.githubusercontent.com/${benchRepository}/main/README.md`;
/**
 * The downloaded PNG is about 2,640 px wide and 750 KB. The build ships it as WebP: at full width for the dialog,
 * and at the landing page thumbnail's 1x and 2x widths.
 */
const chartFile = 'bench/chart.webp';
const thumbWidths = [660, 1_320];
const webpQuality = 75;

export interface Bench {
	/** The full-size chart's URL on the site, or `undefined` when the bench repository couldn't be read at build time. */
	chart?: string;
	/** Smaller copies of the chart for the thumbnail, in the build only. */
	thumbs?: { src: string; width: number }[];
	/** Hardware the chart was measured on, from the bench README's "Ran on" line. */
	hardware?: string;
	/** Date of the run, from the bench README's "Last updated" line. */
	date?: string;
	/** The nitro-ui-macos version measured, from the chart's alt text, such as "nitro-ui-macos 0.0.4". */
	version?: string;
	/** The chart's size in pixels, read from its PNG header. */
	width?: number;
	height?: number;
}

/** A PNG's width and height, which its IHDR chunk stores as big-endian integers at bytes 16 and 20. */
function pngSize(png: Uint8Array) {
	const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
	return png.byteLength >= 24 ? { width: view.getUint32(16), height: view.getUint32(20) } : {};
}

/** The first capture of `pattern` in the first of `files` that has the file and a match. */
async function readMatch(files: string[], pattern: RegExp, what: string) {
	for (const file of files) {
		const source = await readFile(path.join(repoRoot, file), 'utf8').catch((error: unknown) => {
			if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
			throw error;
		});
		const match = source === undefined ? undefined : pattern.exec(source)?.[1];
		if (match) return match;
	}
	throw new Error(`Couldn't read ${what} from ${files.join(' or ')}`);
}

function stripMarkdown(text: string) {
	return text
		.replaceAll(/\s*\([^)]*\)/g, '')
		.replaceAll(/\*\*|`/g, '')
		.trim();
}

async function readBench(): Promise<{ bench: Bench; chart?: Uint8Array; chartUrl?: string }> {
	try {
		const response = await fetch(benchReadme);
		if (!response.ok) throw new Error(`${benchReadme} returned ${response.status}`);
		const readme = await response.text();
		const [, imageAlt = '', image] = /!\[([^\]]*)\]\(([^)\s]+\.png)\)/.exec(readme) ?? [];
		if (!image) throw new Error('no chart image in the bench README');
		const chartUrl = new URL(image, benchReadme).href;
		const chartResponse = await fetch(chartUrl);
		if (!chartResponse.ok) throw new Error(`${chartUrl} returned ${chartResponse.status}`);
		const date = /\*\*Last updated\*\*:\s*(\d{4}-\d{2}-\d{2})/.exec(readme)?.[1];
		const ranOn = /\*\*Ran on\*\*:\s*(.+)/.exec(readme)?.[1];
		// "14-inch MacBook Pro (`Mac15,3`), Apple M3 (8 cores), 24 GB RAM, ..." keeps the machine and the chip.
		const hardware = ranOn ? stripMarkdown(ranOn).split(/,\s*/).slice(0, 2).join(', ') : undefined;
		const version = /nitro-ui-macos \d[\w.-]*/.exec(imageAlt)?.[0];
		const chart = new Uint8Array(await chartResponse.arrayBuffer());
		return {
			bench: {
				chart: `/${chartFile}`,
				thumbs: thumbWidths.map((width) => ({ src: `/${thumbFile(width)}`, width })),
				date,
				hardware,
				version,
				...pngSize(chart),
			},
			chart,
			chartUrl,
		};
	} catch (error) {
		console.warn(
			`[project-data] Couldn't read the benchmark results, the section links to the repository only: ${String(error)}`,
		);
		return { bench: {} };
	}
}

function thumbFile(width: number) {
	return chartFile.replace(/\.webp$/, `-${width}.webp`);
}

/** The chart re-encoded as WebP at `width`, keeping its aspect ratio. */
async function chartWebp(png: Uint8Array, size: { width: number; height: number }, width: number) {
	const height = Math.round((size.height * width) / size.width);
	return render(image({ src: png, width, height }), { width, height, format: 'webp', quality: webpQuality });
}

/**
 * Build-time facts about the project, exposed as `virtual:project-data`: the supported NitroUI version and macOS
 * minimum (read from the package source, never hard-coded) and the latest benchmark chart, downloaded once per build.
 */
export function projectData(): Plugin {
	let loaded: Promise<{ code: string; chart?: Uint8Array; size: { width?: number; height?: number } }> | undefined;
	let isBuild = false;

	const load = async () => {
		const [nitroUiVersion, minimumMacOS, bench] = await Promise.all([
			readMatch(
				// Releases up to 0.0.6 kept the pin in nitro-ui-macos, and the deploy reads the latest release's copy.
				['packages/desktop-tooling/src/versions.ts', `${guidesPackage}/src/versions.ts`],
				/SUPPORTED_NITRO_UI_VERSION\s*=\s*'([^']+)'/,
				'the supported NitroUI version',
			),
			readMatch(
				[`${guidesPackage}/src/config.ts`],
				/minimumMacOS:\s*z\.[\s\S]*?\.default\('([\d.]+)'\)/,
				'the default minimumMacOS',
			),
			readBench(),
		]);
		const data = {
			nitroUiVersion,
			minimumMacOS,
			// In dev the chart loads straight from GitHub; the build ships its own copies.
			bench: isBuild || !bench.chartUrl ? bench.bench : { ...bench.bench, chart: bench.chartUrl, thumbs: undefined },
		};
		return { code: `export default ${JSON.stringify(data)};`, chart: bench.chart, size: bench.bench };
	};

	return {
		name: 'project-data',
		configResolved(config) {
			isBuild = config.command === 'build';
		},
		resolveId(id) {
			return id === moduleId ? resolvedId : undefined;
		},
		async load(id) {
			if (id !== resolvedId) return undefined;
			loaded ??= load();
			return (await loaded).code;
		},
		async generateBundle() {
			if (this.environment.name !== 'client') return;
			loaded ??= load();
			const { chart, size } = await loaded;
			if (!chart || !size.width || !size.height) return;
			const full = { width: size.width, height: size.height };
			const files = [
				{ fileName: chartFile, width: full.width },
				...thumbWidths.map((width) => ({ fileName: thumbFile(width), width })),
			];
			for (const { fileName, width } of files) {
				this.emitFile({ type: 'asset', fileName, source: await chartWebp(chart, full, width) });
			}
		},
	};
}
