import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { repoRoot } from './remark-guides.ts';

import { guidesPackage } from '../src/lib/guides.ts';

import type { Plugin } from 'vite';

const moduleId = 'virtual:project-data';
const resolvedId = `\0${moduleId}`;

const benchRepository = 'imranbarbhuiya/nitro-ui-desktop-bench';
const benchRaw = `https://raw.githubusercontent.com/${benchRepository}/main/`;
const benchBlob = `https://github.com/${benchRepository}/blob/main/`;

/** One framework's medians from a benchmark run. A measure the run didn't take is left out. */
export interface BenchEntry {
	/** The run's id for the app, such as `swiftui-list`. */
	id: string;
	label: string;
	/** What draws the app's views. */
	renders: string;
	/** `true` for the NitroUI app. */
	ours?: boolean;
	/** The `.app` on disk. */
	sizeBytes?: number;
	/** From launch to the first frame with rows, warm. */
	warmStartMs?: number;
	/** Physical footprint with the 100,000-row list open. */
	memoryMB?: number;
	/** Physical footprint right after scrolling. */
	memoryAfterScrollMB?: number;
	/** CPU time over 30 idle seconds. */
	idleCpuMs?: number;
	/** CPU time over a 10 second scroll. */
	scrollCpuMs?: number;
	/** CPU time per 1,000 counter updates. */
	updateCpuMs?: number;
	/** Mounting 2,000 rows that aren't virtualized. */
	mountMs?: number;
	/** The 99th percentile frame while scrolling. */
	scrollP99Ms?: number;
	/** Frames per second while scrolling. */
	scrollFps?: number;
}

export interface Bench {
	/** Every framework's medians, or `undefined` when the bench repository couldn't be read at build time. */
	entries?: BenchEntry[];
	/** Hardware the run was measured on, from the bench README's "Ran on" line. */
	hardware?: string;
	/** Date of the run, from the bench README's "Last updated" line. */
	date?: string;
	/** The nitro-ui-macos version measured, such as "nitro-ui-macos 0.0.6". */
	version?: string;
	/** The run's summary tables and its chart image, on GitHub. */
	summaryUrl?: string;
	chartUrl?: string;
}

/** How each framework draws, by run id. An id missing here is shown by its id and counted as its own renderer. */
const frameworks: Partial<Record<string, { label: string; renders: string }>> = {
	appkit: { label: 'AppKit', renders: 'AppKit' },
	'swiftui-list': { label: 'SwiftUI List', renders: 'SwiftUI' },
	'swiftui-lazyvstack': { label: 'SwiftUI LazyVStack', renders: 'SwiftUI' },
	'nitro-ui': { label: 'NitroUI', renders: 'AppKit' },
	electron: { label: 'Electron', renders: 'Chromium' },
	tauri: { label: 'Tauri 2', renders: 'WKWebView' },
	gpui: { label: 'GPUI', renders: 'Metal' },
	rune: { label: 'Rune', renders: 'Metal' },
	electrobun: { label: 'Electrobun', renders: 'WKWebView' },
};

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

/** A summary value: the median of its samples, or the number itself. */
function median(value: unknown) {
	if (typeof value === 'number') return value;
	if (typeof value === 'object' && value !== null && 'median' in value && typeof value.median === 'number') {
		return value.median;
	}
	return undefined;
}

function benchEntry(row: Record<string, unknown>): BenchEntry | undefined {
	if (typeof row.app !== 'string' || row.unsupported === true) return undefined;
	const size = row.size as { appDiskBytes?: unknown } | undefined;
	const framework = frameworks[row.app];
	return {
		id: row.app,
		label: framework?.label ?? row.app,
		renders: framework?.renders ?? row.app,
		ours: row.app === 'nitro-ui' || undefined,
		sizeBytes: median(size?.appDiskBytes),
		warmStartMs: median(row.warmStartFirstFrameMs),
		memoryMB: median(row.memBaselineFootprintMB),
		memoryAfterScrollMB: median(row.memAfterScrollFootprintMB),
		idleCpuMs: median(row.idleCpuMs),
		scrollCpuMs: median(row.scrollCpuMs),
		updateCpuMs: median(row.updateCpuPer1kMs),
		mountMs: median(row.mountMs),
		scrollP99Ms: median(row.scrollP99Ms),
		scrollFps: median(row.scrollEffectiveFps),
	};
}

/**
 * The latest run in the bench repository: its README names the run's folder, hardware and date, and the folder's
 * `summary.json` has each framework's medians.
 */
async function readBench(): Promise<Bench> {
	try {
		const response = await fetch(`${benchRaw}README.md`);
		if (!response.ok) throw new Error(`the bench README returned ${response.status}`);
		const readme = await response.text();
		const [, imageAlt = '', chart] = /!\[([^\]]*)\]\(([^)\s]+\/chart\.png)\)/.exec(readme) ?? [];
		if (!chart) throw new Error('no chart image in the bench README');
		const folder = chart.replace(/chart\.png$/, '');
		const summary = await fetch(`${benchRaw}${folder}summary.json`);
		if (!summary.ok) throw new Error(`${folder}summary.json returned ${summary.status}`);
		const rows: Record<string, unknown>[] = await summary.json();
		const entries = rows.map(benchEntry).filter((entry) => entry !== undefined);
		if (!entries.some((entry) => entry.ours)) throw new Error('no NitroUI entry in the summary');
		const ranOn = /\*\*Ran on\*\*:\s*(.+)/.exec(readme)?.[1];
		return {
			entries,
			// "14-inch MacBook Pro (`Mac15,3`), Apple M3 (8 cores), 24 GB RAM, ..." keeps the machine and the chip.
			hardware: ranOn ? stripMarkdown(ranOn).split(/,\s*/).slice(0, 2).join(', ') : undefined,
			date: /\*\*Last updated\*\*:\s*(\d{4}-\d{2}-\d{2})/.exec(readme)?.[1],
			version: /nitro-ui-macos \d[\w.-]*/.exec(imageAlt)?.[0],
			summaryUrl: `${benchBlob}${folder}summary.md`,
			chartUrl: `${benchBlob}${chart}`,
		};
	} catch (error) {
		console.warn(
			`[project-data] Couldn't read the benchmark results, the page links to the repository only: ${String(error)}`,
		);
		return {};
	}
}

/**
 * Build-time facts about the project, exposed as `virtual:project-data`: the released version, the supported NitroUI
 * version and macOS minimum (read from the package source, never hard-coded) and the latest benchmark run, downloaded
 * once per build.
 */
export function projectData(): Plugin {
	let loaded: Promise<string> | undefined;

	const load = async () => {
		const [version, nitroUiVersion, minimumMacOS, bench] = await Promise.all([
			readMatch([`${guidesPackage}/package.json`], /"version":\s*"([^"]+)"/, 'the nitro-ui-macos version'),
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
		return `export default ${JSON.stringify({ version, nitroUiVersion, minimumMacOS, bench })};`;
	};

	return {
		name: 'project-data',
		resolveId(id) {
			return id === moduleId ? resolvedId : undefined;
		},
		async load(id) {
			if (id !== resolvedId) return undefined;
			loaded ??= load();
			return loaded;
		},
	};
}
