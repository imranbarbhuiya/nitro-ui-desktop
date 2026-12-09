import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { repoRoot } from './remark-guides.ts';

import { guidesPackage } from '../src/lib/guides.ts';

import type { Plugin } from 'vite';

const moduleId = 'virtual:project-data';
const resolvedId = `\0${moduleId}`;

const benchRepository = 'imranbarbhuiya/nitro-ui-desktop-bench';
const benchReadme = `https://raw.githubusercontent.com/${benchRepository}/main/README.md`;
/** Where the downloaded chart is written in the client build. */
const chartFile = 'bench/chart.png';

export interface Bench {
	/** The chart's URL on the site, or `undefined` when the bench repository couldn't be read at build time. */
	chart?: string;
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

async function readMatch(file: string, pattern: RegExp, what: string) {
	const source = await readFile(path.join(repoRoot, file), 'utf8');
	const match = pattern.exec(source)?.[1];
	if (!match) throw new Error(`Couldn't read ${what} from ${file}`);
	return match;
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
		return { bench: { chart: `/${chartFile}`, date, hardware, version, ...pngSize(chart) }, chart, chartUrl };
	} catch (error) {
		console.warn(
			`[project-data] Couldn't read the benchmark results, the section links to the repository only: ${String(error)}`,
		);
		return { bench: {} };
	}
}

/**
 * Build-time facts about the project, exposed as `virtual:project-data`: the supported NitroUI version and macOS
 * minimum (read from the package source, never hard-coded) and the latest benchmark chart, downloaded once per build.
 */
export function projectData(): Plugin {
	let loaded: Promise<{ code: string; chart?: Uint8Array; chartUrl?: string }> | undefined;
	let isBuild = false;

	const load = async () => {
		const [nitroUiVersion, minimumMacOS, bench] = await Promise.all([
			readMatch(
				`${guidesPackage}/src/versions.ts`,
				/SUPPORTED_NITRO_UI_VERSION\s*=\s*'([^']+)'/,
				'the supported NitroUI version',
			),
			readMatch(
				`${guidesPackage}/src/config.ts`,
				/minimumMacOS:\s*z\.[\s\S]*?\.default\('([\d.]+)'\)/,
				'the default minimumMacOS',
			),
			readBench(),
		]);
		const data = {
			nitroUiVersion,
			minimumMacOS,
			// In dev the chart loads straight from GitHub; the build ships its own copy.
			bench: isBuild || !bench.chartUrl ? bench.bench : { ...bench.bench, chart: bench.chartUrl },
		};
		return { code: `export default ${JSON.stringify(data)};`, chart: bench.chart, chartUrl: bench.chartUrl };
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
			const { chart } = await loaded;
			if (chart) this.emitFile({ type: 'asset', fileName: chartFile, source: chart });
		},
	};
}
