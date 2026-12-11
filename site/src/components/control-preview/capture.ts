/**
 * Real captures of the controls, taken from the demo app. They are optional: a control guide shows its capture only
 * when `src/assets/captures/manifest.json` lists one for it and both image files exist.
 */
interface CaptureManifest {
	/** The nitro-ui-macos version the demo app was built from. */
	version: string;
	/** The macOS version the captures were taken on, like `27.2`. */
	macOS: string;
	/** Image paths relative to `src/assets/captures/` and the images' size in pixels, by control guide, like `button`. */
	controls?: Partial<Record<string, { light: string; dark: string; width: number; height: number }>>;
	screens?: unknown;
}

// Globs rather than imports, so the site builds before any capture exists.
const manifests = import.meta.glob<CaptureManifest>('/src/assets/captures/manifest.json', {
	eager: true,
	import: 'default',
});
const images = import.meta.glob<string>('/src/assets/captures/**/*.{png,webp,avif,jpg,jpeg}', {
	eager: true,
	query: '?url',
	import: 'default',
});

const manifest = Object.values(manifests).at(0);

function image(file: string) {
	return images[`/src/assets/captures/${file.replace(/^\.?\//, '')}`];
}

export interface ControlCapture {
	version: string;
	macOS: string;
	/** The control's size in points: the images are captured at 2x. */
	width: number;
	height: number;
	light: string;
	dark: string;
}

/** The capture of a control in both appearances, or `undefined` when the manifest or a file is missing. */
export function controlCapture(name: string | undefined): ControlCapture | undefined {
	const entry = name ? manifest?.controls?.[name] : undefined;
	if (!manifest || !entry) return undefined;
	const light = image(entry.light);
	const dark = image(entry.dark);
	if (!light || !dark) return undefined;
	return {
		version: manifest.version,
		macOS: manifest.macOS,
		width: entry.width / 2,
		height: entry.height / 2,
		light,
		dark,
	};
}
