import manifest from '@/assets/captures/manifest.json';

/** Each control's image files and their size in pixels, by control guide, like `button`. */
const controls: Partial<Record<string, { light: string; dark: string; width: number; height: number }>> =
	manifest.controls;
const images = import.meta.glob<string>('/src/assets/captures/control-*.webp', {
	eager: true,
	query: '?url',
	import: 'default',
});

export interface ControlCapture {
	/** The nitro-ui-macos version the demo app was built from. */
	version: string;
	/** The macOS version the captures were taken on, like `27.2`. */
	macOS: string;
	/** The control's size in points: the images are captured at 2x. */
	width: number;
	height: number;
	light: string;
	dark: string;
}

/**
 * The real control in both appearances, from the demo app. `undefined` for a control guide that has no capture yet.
 */
export function controlCapture(name: string | undefined): ControlCapture | undefined {
	const entry = name ? controls[name] : undefined;
	if (!entry) return undefined;
	return {
		version: manifest.version,
		macOS: manifest.macOS,
		width: entry.width / 2,
		height: entry.height / 2,
		light: images[`/src/assets/captures/${entry.light}`],
		dark: images[`/src/assets/captures/${entry.dark}`],
	};
}
