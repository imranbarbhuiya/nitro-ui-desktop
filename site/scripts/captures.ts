/**
 * Turns the PNGs that the demo app's capture mode saved into the site's assets: `bun scripts/captures.ts <dir>`, which
 * `bun run captures` in `apps/macos-demo` runs after capturing. Each PNG becomes a WebP in `src/assets/captures/` at
 * its own (2x) size, the screens also at half that for 1x displays, and `manifest.json` lists them with the release,
 * macOS version and date they were captured on. The app decides what there is to capture; this fails when a capture
 * has no light or dark half, or when a control guide has no capture.
 *
 * `bun scripts/captures.ts <dir> --windows` does the same for screens captured on Windows, in
 * `src/assets/captures/windows/`. Those are 1x and have no controls.
 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { render } from 'takumi-js';
import { image } from 'takumi-js/helpers';

import { guidesPackage } from '../src/lib/guides.ts';
import { repoRoot } from '../vite/remark-guides.ts';

const args = process.argv.slice(2);
const windows = args.includes('--windows');
const outputDir = path.join(import.meta.dirname, '../src/assets/captures', windows ? 'windows' : '');
const versionedPackage = windows ? 'packages/nitro-ui-windows' : guidesPackage;
const webpQuality = 82;
type Appearance = 'dark' | 'light';
type Kind = 'control' | 'screen';

interface Entry {
	light: string;
	dark: string;
	/** The pixel size of the file, which is 2x on macOS. */
	width: number;
	height: number;
}

/** What the capture run wrote next to the PNGs: the system's version and the date of the run. */
interface CaptureInfo {
	macOS?: string;
	/** Like `Windows 11 25H2`. */
	windows?: string;
	capturedAt: string;
}

const rawDir = args.find((arg) => !arg.startsWith('--')) ?? '';
if (!rawDir) throw new Error('Usage: bun scripts/captures.ts <raw-capture-dir> [--windows]');

/** A PNG's width and height, which its IHDR chunk stores as big-endian integers at bytes 16 and 20. */
function pngSize(png: Uint8Array, file: string) {
	if (png.byteLength < 24) throw new Error(`${file} is not a PNG`);
	const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
	return { width: view.getUint32(16), height: view.getUint32(20) };
}

async function webp(png: Uint8Array, width: number, height: number) {
	return render(image({ src: png, width, height }), { width, height, format: 'webp', quality: webpQuality });
}

const info = JSON.parse(await readFile(path.join(rawDir, 'capture-info.json'), 'utf8')) as CaptureInfo;
const { version } = JSON.parse(await readFile(path.join(repoRoot, versionedPackage, 'package.json'), 'utf8')) as {
	version: string;
};

const captures = new Map<string, { kind: Kind; name: string; files: Partial<Record<Appearance, string>> }>();
for (const file of (await readdir(rawDir)).toSorted((a, b) => a.localeCompare(b))) {
	const match = /^(?<kind>screen|control)-(?<name>[\da-z-]+)-(?<appearance>light|dark)\.png$/.exec(file);
	if (!match?.groups) continue;
	const { kind, name, appearance } = match.groups as { kind: Kind; name: string; appearance: Appearance };
	const capture = captures.get(`${kind}-${name}`) ?? { kind, name, files: {} };
	capture.files[appearance] = file;
	captures.set(`${kind}-${name}`, capture);
}

if (!(windows ? info.windows : info.macOS)) {
	throw new Error(`${rawDir} was not captured on ${windows ? 'Windows' : 'macOS'}`);
}

const controlGuides = windows
	? []
	: (await readdir(path.join(repoRoot, guidesPackage, 'docs/controls')))
			.filter((file) => file.endsWith('.md') && file !== 'index.md')
			.map((file) => file.slice(0, -'.md'.length));
const missing = controlGuides.filter((slug) => !captures.has(`control-${slug}`));
if (missing.length > 0) throw new Error(`No capture in ${rawDir} for the controls: ${missing.join(', ')}`);

await mkdir(outputDir, { recursive: true });
const written = new Map<string, number>();
const manifest = {
	version,
	...(windows ? { windows: info.windows } : { macOS: info.macOS }),
	capturedAt: info.capturedAt,
	screens: {} as Record<string, Entry>,
	controls: {} as Record<string, Entry>,
};

/** Writes one capture's WebP files and returns the pixel size of the PNG. */
async function convert(kind: Kind, name: string, appearance: Appearance, file: string | undefined) {
	if (!file) throw new Error(`${kind}-${name} has no ${appearance} capture in ${rawDir}`);
	const png = await readFile(path.join(rawDir, file));
	const size = pngSize(png, file);
	const base = `${kind}-${name}-${appearance}`;
	const variants = [{ fileName: `${base}.webp`, ...size }];
	if (kind === 'screen' && !windows) {
		variants.push({
			fileName: `${base}@1x.webp`,
			width: Math.round(size.width / 2),
			height: Math.round(size.height / 2),
		});
	}
	for (const variant of variants) {
		const bytes = await webp(png, variant.width, variant.height);
		await writeFile(path.join(outputDir, variant.fileName), bytes);
		written.set(variant.fileName, bytes.byteLength);
	}
	return size;
}

for (const { kind, name, files } of captures.values()) {
	const light = await convert(kind, name, 'light', files.light);
	const dark = await convert(kind, name, 'dark', files.dark);
	if (light.width !== dark.width || light.height !== dark.height) {
		throw new Error(`${kind}-${name}: the light and dark captures differ in size`);
	}
	manifest[kind === 'screen' ? 'screens' : 'controls'][name] = {
		light: `${kind}-${name}-light.webp`,
		dark: `${kind}-${name}-dark.webp`,
		width: light.width,
		height: light.height,
	};
}

// A capture that was renamed or dropped leaves its old file behind otherwise.
for (const file of await readdir(outputDir)) {
	if (file.endsWith('.webp') && !written.has(file)) await rm(path.join(outputDir, file));
}
await writeFile(path.join(outputDir, 'manifest.json'), `${JSON.stringify(manifest, null, '\t')}\n`);

const total = [...written.values()].reduce((sum, bytes) => sum + bytes, 0);
console.log(
	`Wrote ${written.size} images (${(total / 1_000_000).toFixed(2)} MB) and manifest.json to src/assets/captures: ` +
		`${Object.keys(manifest.screens).length} screens, ${Object.keys(manifest.controls).length} controls.`,
);
