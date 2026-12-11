import { useState } from 'react';

import poster from '@/assets/desktop-lab-poster-720.webp';
import posterLarge from '@/assets/desktop-lab-poster-1440.webp';
import video from '@/assets/desktop-lab.mp4';

import { MediaDialog } from './media-dialog';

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
	macOS: string;
	capturedAt: string;
	screens: Partial<Record<string, Capture>>;
}

// Globs rather than imports, so the page still builds before the first captures have been made.
const manifest = Object.values(
	import.meta.glob<Manifest>('@/assets/captures/manifest.json', { eager: true, import: 'default' }),
).at(0);
// Only the screens: the control captures are small enough to be inlined, and the landing page doesn't show them.
const files = import.meta.glob<string>('@/assets/captures/screen-*.webp', {
	eager: true,
	query: '?url',
	import: 'default',
});
const urlOf = (name: string) => Object.entries(files).find(([path]) => path.endsWith(`/${name}`))?.[1];
/** A capture at both sizes the converter writes: the full one, and the half-size copy next to it. */
function sources(name: string) {
	const full = urlOf(name);
	const half = urlOf(name.replace(/\.webp$/, '@1x.webp'));
	return { src: full, srcSet: full && half ? `${half} 1200w, ${full} 2400w` : undefined };
}

/** The demo app's screens in the order the page shows them, with what each one proves. */
const screens: { key: string; name: string; what: string }[] = [
	{ key: 'inbox', name: 'Inbox', what: 'A 100,000-row list with live search from the toolbar.' },
	{ key: 'controls', name: 'Controls', what: 'Every native control in nitro-ui-desktop, in one window.' },
	{ key: 'liquid-glass', name: 'Liquid Glass', what: 'Liquid Glass lenses that morph and merge over moving colour.' },
	{ key: 'overview', name: 'Overview', what: 'A split view with a source list, a unified toolbar and an inspector.' },
	{ key: 'composer', name: 'Composer', what: 'Native text editing with IME input, undo and redo.' },
	{
		key: 'desktop',
		name: 'Desktop',
		what: 'Windows, menus, sheets, the tray and the Dock badge, from the desktop APIs.',
	},
];

function Tour() {
	return (
		<MediaDialog label="Desktop Lab tour" trigger="Watch the one-minute tour" triggerClassName="btn quiet">
			{/* A screen recording with no speech or sound, so it has no captions. */}
			<video controls height={960} playsInline poster={posterLarge} preload="none" src={video} width={1_440} />
		</MediaDialog>
	);
}

/**
 * The demo app as it really looks: captures written by the app itself while it runs, not drawings. Until the first
 * set exists the section shows the recorded tour's poster instead.
 */
export function RealApp() {
	const shots = screens
		.map((screen) => ({ ...screen, capture: manifest?.screens[screen.key] }))
		.filter((screen): screen is typeof screen & { capture: Capture } => screen.capture !== undefined);
	const [key, setKey] = useState(shots[0]?.key);
	const shown = shots.find((shot) => shot.key === key) ?? shots.at(0);

	const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
		const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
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
					<p className="eyebrow">The real thing</p>
					<h2 id="real-title">Not drawn. Captured.</h2>
				</div>
				<p>
					Skylog above is a drawing, so you can take it apart. This is Desktop Lab, the demo app in the repository,
					{manifest ? ' captured by the app itself while it runs' : ' recorded while it runs'}: every control on screen
					is the AppKit one.
				</p>
			</div>
			{manifest && shown ? (
				<div className="real">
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
								{shot.name}
							</button>
						))}
					</div>
					<figure aria-labelledby={`real-tab-${shown.key}`} id="real-panel" role="tabpanel">
						{/* Keyed by screen, so each one fades in rather than swapping under the reader. */}
						<div className="real-shot" key={shown.key}>
							{(['light', 'dark'] as const).map((theme) => (
								<img
									alt={theme === 'dark' ? `Desktop Lab on macOS, the ${shown.name} screen. ${shown.what}` : ''}
									className={`real-${theme}`}
									decoding="async"
									height={shown.capture.height}
									key={theme}
									loading="lazy"
									sizes="(max-width: 1340px) calc(100vw - 80px), 1160px"
									{...sources(shown.capture[theme])}
									width={shown.capture.width}
								/>
							))}
						</div>
						<figcaption>
							<span>
								<b>{shown.what}</b> Captured from nitro-ui-macos {manifest.version} on macOS {manifest.macOS}.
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
