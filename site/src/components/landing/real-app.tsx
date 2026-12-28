import { Inbox, SlidersHorizontal, Layers, PanelsTopLeft, PenLine, Monitor } from 'lucide-react';
import { useState } from 'react';

import poster from '@/assets/desktop-lab-poster-720.webp';
import posterLarge from '@/assets/desktop-lab-poster-1440.webp';
import video from '@/assets/desktop-lab.mp4';
import { repositoryUrl } from '@/lib/guides';

import { MediaDialog } from './media-dialog';

import type { Desktop } from './explorer';
import type { KeyboardEvent } from 'react';

interface Capture {
	light: string;
	dark: string;
	width: number;
	height: number;
}

/** What `scripts/captures.ts` writes next to the images it converts. */
interface Manifest {
	version: string;
	capturedAt: string;
	screens: Partial<Record<string, Capture>>;
}

// Globs rather than imports, so the page still builds before the first captures have been made.
const macManifest = Object.values(
	import.meta.glob<Manifest & { macOS: string }>('@/assets/captures/manifest.json', {
		eager: true,
		import: 'default',
	}),
).at(0);
const windowsManifest = Object.values(
	import.meta.glob<Manifest & { windows: string }>('@/assets/captures/windows/manifest.json', {
		eager: true,
		import: 'default',
	}),
).at(0);
// Only the screens: the control captures are small enough to be inlined, and the landing page doesn't show them.
const files = import.meta.glob<string>(['@/assets/captures/screen-*.webp', '@/assets/captures/windows/screen-*.webp'], {
	eager: true,
	query: '?url',
	import: 'default',
});
const urlOf = (file: string) => Object.entries(files).find(([path]) => path.endsWith(`/captures/${file}`))?.[1];
/** A capture at its own size and, for the 2x ones, the half-size copy the converter writes next to it. */
function sources(file: string, width: number) {
	const full = urlOf(file);
	const half = urlOf(file.replace(/\.webp$/, '@1x.webp'));
	return { src: full, srcSet: full && half ? `${half} ${width / 2}w, ${full} ${width}w` : undefined };
}

/** Where each platform's captures are, and what they were taken from. */
const platforms = {
	mac: {
		name: 'macOS',
		manifest: macManifest,
		folder: '',
		source: macManifest && `nitro-ui-macos ${macManifest.version} on macOS ${macManifest.macOS}`,
	},
	win: {
		name: 'Windows',
		manifest: windowsManifest,
		folder: 'windows/',
		source: windowsManifest && `nitro-ui-windows ${windowsManifest.version} on ${windowsManifest.windows}`,
	},
} satisfies Record<Desktop, { name: string; manifest?: Manifest; folder: string; source?: string }>;

/** The demo app's screens in the order the page shows them, with what each one proves. */
const screens: {
	icon: typeof Inbox;
	key: string;
	name: string;
	what: string;
	windows?: { name?: string; what: string };
}[] = [
	{
		key: 'inbox',
		icon: Inbox,
		name: 'Inbox',
		what: 'A 100,000-row list with live search from the toolbar.',
		windows: { what: 'A 100,000-row list with live search from the sidebar.' },
	},
	{
		key: 'controls',
		icon: SlidersHorizontal,
		name: 'Controls',
		what: 'Every native control in nitro-ui-desktop, in one window.',
	},
	{
		key: 'liquid-glass',
		icon: Layers,
		name: 'Liquid Glass',
		what: 'Liquid Glass lenses that morph and merge over moving colour.',
		windows: { name: 'Glass', what: 'The same glass views, drawn as acrylic over moving colour.' },
	},
	{
		key: 'overview',
		icon: PanelsTopLeft,
		name: 'Overview',
		what: 'A split view with a source list, a unified toolbar and an inspector.',
	},
	{ key: 'composer', icon: PenLine, name: 'Composer', what: 'Native text editing with IME input, undo and redo.' },
	{
		key: 'desktop',
		icon: Monitor,
		name: 'Desktop',
		what: 'Windows, menus, sheets, the tray and the Dock badge, from the desktop APIs.',
		windows: { what: 'Windows, menus, dialogs, the tray and the taskbar badge, from the desktop APIs.' },
	},
];

function Tour() {
	return (
		<MediaDialog label="Desktop Lab tour on macOS" trigger="Watch the macOS tour" triggerClassName="btn quiet">
			{/* A screen recording with no speech or sound, so it has no captions. */}
			<video controls height={960} playsInline poster={posterLarge} preload="none" src={video} width={1_440} />
		</MediaDialog>
	);
}

/** One screen in both appearances, in one window: light up to the divider and dark after it. */
function Compare({
	name,
	platform,
	capture,
	split,
	onSplit,
}: {
	readonly name: string;
	readonly platform: (typeof platforms)[Desktop];
	readonly capture: Capture;
	/** How much of the window is light, in percent from its left edge. */
	readonly split: number;
	readonly onSplit: (split: number) => void;
}) {
	return (
		<div className="real-shot">
			<div className="real-window" style={{ '--split': `${split}%` }}>
				{(['light', 'dark'] as const).map((theme) => (
					<img
						alt={`Desktop Lab on ${platform.name}, the ${name} screen in ${theme} mode`}
						className={`real-${theme}`}
						decoding="async"
						height={capture.height}
						key={theme}
						loading="lazy"
						sizes="(max-width: 900px) 95vw, 900px"
						{...sources(platform.folder + capture[theme], capture.width)}
						width={capture.width}
					/>
				))}
				<input
					aria-label="Compare light and dark mode"
					aria-valuetext={`${split}% light, ${100 - split}% dark`}
					max={100}
					min={0}
					onChange={(event) => onSplit(event.currentTarget.valueAsNumber)}
					type="range"
					value={split}
				/>
			</div>
		</div>
	);
}

/**
 * The demo app as it really looks: captures written by the app itself while it runs, not drawings. Until the first
 * set exists the section shows the recorded tour's poster instead.
 */
export function RealApp({
	desktop,
	onDesktop,
}: {
	readonly desktop: Desktop;
	readonly onDesktop: (desktop: Desktop) => void;
}) {
	const platform = platforms[desktop];
	const shots = screens
		.map((screen) => ({
			...screen,
			...(desktop === 'win' && screen.windows),
			capture: platform.manifest?.screens[screen.key],
		}))
		.filter((screen): screen is typeof screen & { capture: Capture } => screen.capture !== undefined);
	const [key, setKey] = useState(shots[0]?.key);
	const [split, setSplit] = useState(50);
	const shown = shots.find((shot) => shot.key === key) ?? shots.at(0);

	const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
		const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 1, ArrowUp: -1 }[event.key];
		if (step === undefined || !shown) return;
		event.preventDefault();
		const next = (shots.indexOf(shown) + step + shots.length) % shots.length;
		setKey(shots[next].key);
		event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
	};

	return (
		<section aria-labelledby="real-title" className="wrap block" id="real">
			<div className="head">
				<div>
					<p className="eyebrow">Demo app</p>
					<h2 id="real-title">Desktop Lab on {platform.name}</h2>
				</div>
				<p>
					One NitroUI app from one <code>src/</code>, captured on both desktops in light and dark mode. Drag the divider
					to compare.{' '}
					<a className="textlink" href={repositoryUrl + '/tree/main/apps/macos-demo'}>
						View source ↗
					</a>
				</p>
			</div>
			{shown ? (
				<div className="real">
					<div className="real-nav">
						<div aria-label="Desktop Lab platform" className="targets" role="group">
							<button aria-pressed={desktop === 'mac'} onClick={() => onDesktop('mac')} type="button">
								macOS
							</button>
							<button aria-pressed={desktop === 'win'} onClick={() => onDesktop('win')} type="button">
								Windows
							</button>
						</div>
						<div aria-label="Screens of Desktop Lab" className="real-tabs" role="tablist">
							{shots.map((shot) => (
								<button
									aria-controls="real-panel"
									aria-selected={shot.key === shown.key}
									id={`real-tab-${shot.key}`}
									key={shot.key}
									onClick={() => setKey(shot.key)}
									onKeyDown={onTabKey}
									role="tab"
									tabIndex={shot.key === shown.key ? 0 : -1}
									type="button"
								>
									<shot.icon aria-hidden="true" size={17} />
									{shot.name}
								</button>
							))}
						</div>
					</div>
					<figure aria-labelledby={`real-tab-${shown.key}`} id="real-panel" role="tabpanel">
						{/* Keyed by screen, so each one fades in rather than swapping under the reader. */}
						<Compare
							capture={shown.capture}
							key={`${desktop}-${shown.key}`}
							name={shown.name}
							onSplit={setSplit}
							platform={platform}
							split={split}
						/>
						<figcaption>
							<span>
								<b>{shown.what}</b> Captured from {platform.source}.
							</span>
							<Tour />
						</figcaption>
					</figure>
				</div>
			) : (
				<figure className="real real-fallback">
					<img
						alt="Desktop Lab on macOS, showing its gallery of native controls"
						decoding="async"
						height={960}
						loading="lazy"
						sizes="(max-width: 1100px) calc(100vw - 32px), 1240px"
						src={poster}
						srcSet={`${poster} 720w, ${posterLarge} 1440w`}
						width={1_440}
					/>
					<figcaption>
						<span>
							<b>A 100,000-row inbox, Liquid Glass, native controls and the desktop APIs.</b> One minute, no sound.
						</span>
						<Tour />
					</figcaption>
				</figure>
			)}
		</section>
	);
}
