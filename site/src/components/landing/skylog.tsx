import { targets, views } from './data';
import { cx } from './scenes/kit';
import { StarChart } from './star-chart';

import type { LayerKey, TargetKey } from './data';
import type { ReactNode } from 'react';

/** Skylog's state, shared by both devices: the same component tree drives the desktop and the phone. */
export interface SkylogState {
	view: number;
	target: TargetKey;
	tracking: boolean;
	capturing: boolean;
	/** The frame being captured, counted up while `capturing`. */
	frame: number;
}

/** How many frames one capture takes. */
export const captureFrames = 24;

interface DeviceProps {
	readonly app: SkylogState;
	/** The part to light up, while the reader points at its line of code or has picked it. */
	readonly active: readonly LayerKey[];
	/** Whether this device's controls take keyboard focus. Only one device is in the tab order at a time. */
	readonly focusable?: boolean;
}

/** A plane of the layer stack. It lifts when it, or a part inside it, is active. */
function Plane({
	className,
	layer,
	contains = [],
	active,
	children,
}: {
	readonly className: string;
	readonly layer?: LayerKey;
	readonly contains?: LayerKey[];
	readonly active: readonly LayerKey[];
	readonly children?: ReactNode;
}) {
	const lifted = (layer !== undefined && active.includes(layer)) || contains.some((key) => active.includes(key));
	return (
		<div className={cx('plane', className, lifted && 'lift')} data-key={layer}>
			{children}
		</div>
	);
}

/**
 * The attributes that make a drawn control operable. Pointer clicks are handled once, by the stage; the stage also
 * operates the focused control on Enter or Space. The controls share one tab stop, which the stage moves with the
 * arrow keys, so it sets which one has `tabIndex` 0.
 */
function control(focusable: boolean | undefined, state: { pressed?: boolean; checked?: boolean; label?: string }) {
	if (!focusable) return {};
	return {
		role: state.checked === undefined ? 'button' : 'switch',
		tabIndex: -1,
		'aria-pressed': state.pressed,
		'aria-checked': state.checked,
		'aria-label': state.label,
	};
}

/** A selectable part inside a plane, outlined when active. */
function part(key: LayerKey, active: readonly LayerKey[], hue: string, className?: string) {
	return {
		'data-key': key,
		className: cx(className, active.includes(key) && 'pick'),
		style: { '--hue': hue },
	};
}

const icons: Record<string, ReactNode> = {
	moon: <path d="M10.5 2.2A6 6 0 1 0 13.8 11 5 5 0 0 1 10.5 2.2z" fill="currentColor" />,
	jupiter: (
		<>
			<circle cx="8" cy="8" fill="none" r="5.5" stroke="currentColor" strokeWidth="1.4" />
			<path d="M3 6.5h10M2.8 9.5h10.4" stroke="currentColor" strokeWidth="1.1" />
		</>
	),
	m42: <path d="M8 1.5l1.6 4.9 4.9 1.6-4.9 1.6L8 14.5 6.4 9.6 1.5 8l4.9-1.6z" fill="currentColor" />,
	m31: (
		<>
			<ellipse
				cx="8"
				cy="8"
				fill="none"
				rx="6.5"
				ry="2.6"
				stroke="currentColor"
				strokeWidth="1.4"
				transform="rotate(-30 8 8)"
			/>
			<circle cx="8" cy="8" fill="currentColor" r="1.4" />
		</>
	),
	m45: (
		<>
			<circle cx="5" cy="5" fill="currentColor" r="1.4" />
			<circle cx="10" cy="4" fill="currentColor" r="1.1" />
			<circle cx="8" cy="8.5" fill="currentColor" r="1.5" />
			<circle cx="12" cy="10" fill="currentColor" r="1.1" />
			<circle cx="5" cy="11.5" fill="currentColor" r="1" />
		</>
	),
	calendar: (
		<>
			<rect fill="none" height="11" rx="2" stroke="currentColor" strokeWidth="1.3" width="12" x="2" y="3" />
			<path d="M2 6.5h12M5 1.5v3M11 1.5v3" stroke="currentColor" strokeWidth="1.3" />
		</>
	),
};

const sidebarRows: { target: TargetKey; badge?: string }[] = [
	{ target: 'moon', badge: '92%' },
	{ target: 'jupiter' },
	{ target: 'm42', badge: 'M42' },
	{ target: 'm31', badge: 'M31' },
	{ target: 'm45', badge: 'M45' },
];

const tonight: { target: TargetKey; time: string; altitude: string }[] = [
	{ target: 'jupiter', time: '19:05', altitude: 'Altitude 38°' },
	{ target: 'm42', time: '19:42', altitude: 'Altitude 51°' },
	{ target: 'm45', time: '21:30', altitude: 'Altitude 64°' },
];

// Both devices share the same star field in <defs>, so track the charts that actually display it.
function observeChart(chart: SVGSVGElement) {
	let inView = false;
	const update = () => chart.toggleAttribute('data-visible', inView && !document.hidden);
	const observer = new IntersectionObserver((entries) => {
		// A batch can hold several changes for the chart, oldest first.
		inView = entries.at(-1)?.isIntersecting ?? inView;
		update();
	});
	observer.observe(chart);
	document.addEventListener('visibilitychange', update);
	return () => {
		observer.disconnect();
		document.removeEventListener('visibilitychange', update);
	};
}

function SkyView({ short }: { readonly short?: boolean }) {
	return (
		<div className="view">
			<svg className="sky" preserveAspectRatio="xMidYMid slice" ref={observeChart} viewBox="0 0 480 200">
				<use href="#sky" />
			</svg>
			<svg className="sky" viewBox="0 0 480 200">
				<use href="#sky-subject" />
			</svg>
			<div className="photos">
				{Array.from({ length: 8 }, (_, index) => (
					<i key={index} />
				))}
			</div>
			<div className="notes">
				<p>
					<span>{short ? 'Dec 5' : 'Dec 5, 23:10'}</span> {short ? '' : 'Seeing 4/5. '}Trapezium split cleanly at 120x.
				</p>
				<p>
					<span>{short ? 'Nov 28' : 'Nov 28, 00:40'}</span> {short ? '' : 'Thin cloud from the west. '}18 of 24 frames
					kept.
				</p>
			</div>
		</div>
	);
}

function captureText(app: SkylogState) {
	return `Capturing frame ${app.frame} of ${captureFrames}`;
}

function TargetTitle({ app, active }: DeviceProps) {
	const target = targets[app.target];
	return (
		<div {...part('title', active, 'var(--l-scroll)', 'm-title')}>
			<b>{target.name}</b>
			<span className={cx(app.capturing && 'live')}>{app.capturing ? captureText(app) : target.detail}</span>
		</div>
	);
}

function TonightList({ app, active, compact, focusable }: DeviceProps & { readonly compact?: boolean }) {
	return (
		<div {...part('list', active, 'var(--l-scroll)', 'm-list')}>
			{tonight.map((row) => (
				<div
					className={cx('row', app.target === row.target && 'sel')}
					data-target={row.target}
					key={row.target}
					{...control(focusable, { pressed: app.target === row.target })}
				>
					<span className="tm">{row.time}</span>
					<span>{targets[row.target].name}</span>
					{compact ? null : <span className="m-alt">{row.altitude}</span>}
				</div>
			))}
		</div>
	);
}

function Segments({ app, focusable }: { readonly app: SkylogState; readonly focusable?: boolean }) {
	return views.map((view, index) => (
		<span
			className={cx(app.view === index && 'on')}
			data-index={index}
			key={view}
			{...control(focusable, { pressed: app.view === index })}
		>
			{view}
		</span>
	));
}

export function SkylogMac({ app, active }: DeviceProps) {
	return (
		<div aria-label="Skylog on a Mac" className="dev mac" role="group">
			<Plane active={active} className="p-window" layer="window"></Plane>
			<Plane active={active} className="p-shell" layer="shell">
				<div className="divider" />
			</Plane>
			<Plane active={active} className="p-sidebar" layer="sidebar">
				<div className="sl-section">Tonight</div>
				{sidebarRows.map((row) => (
					<div
						className={cx('sl-row', app.target === row.target && 'sel')}
						data-target={row.target}
						key={row.target}
						{...control(true, { pressed: app.target === row.target })}
					>
						<svg viewBox="0 0 16 16">{icons[row.target]}</svg>
						{targets[row.target].name}
						{row.badge ? <span className="badge">{row.badge}</span> : null}
					</div>
				))}
				<div className="sl-section">Sessions</div>
				{['December 5', 'November 28'].map((session) => (
					<div className="sl-row" key={session}>
						<svg viewBox="0 0 16 16">{icons.calendar}</svg>
						{session}
					</div>
				))}
			</Plane>
			<Plane active={active} className="p-scroll" contains={['title', 'list']} layer="scroll">
				<TargetTitle active={active} app={app} />
				<SkyView />
				<TonightList active={active} app={app} focusable />
			</Plane>
			<Plane active={active} className="p-toolbar" layer="toolbar">
				<div className="lights">
					<i />
					<i />
					<i />
				</div>
				<div className="tb-icon">
					<svg fill="none" stroke="currentColor" strokeWidth="1.4" viewBox="0 0 18 18">
						<rect height="12" rx="2.5" width="14" x="2" y="3" />
						<path d="M7 3v12" />
					</svg>
				</div>
				<div className="tb-title">
					<b>{targets[app.target].name}</b>
					<span className={cx(app.capturing && 'live')}>{app.capturing ? captureText(app) : 'Skylog'}</span>
				</div>
				<div className="tb-search">
					<svg fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 14 14">
						<circle cx="6" cy="6" r="4.2" />
						<path d="m9.2 9.2 3.3 3.3" />
					</svg>
					Search targets
				</div>
				<div className="tb-icon">
					<svg fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 18 18">
						<path d="M9 3.5v11M3.5 9h11" />
					</svg>
				</div>
			</Plane>
			<Plane active={active} className="p-controls" contains={['seg', 'switch', 'button']}>
				<div {...part('seg', active, 'var(--l-control)', 'ctl')}>
					<div aria-label="View" className="seg" data-seg="" role="group">
						<Segments app={app} focusable />
					</div>
				</div>
				<div {...part('switch', active, 'var(--l-control)', 'ctl')}>
					<span className="dim-t">Track</span>
					<div
						className={cx('switch', !app.tracking && 'off')}
						data-switch=""
						{...control(true, { checked: app.tracking, label: 'Track' })}
					/>
				</div>
				<div
					{...part('button', active, 'var(--l-control)', cx('ctl pushbtn', app.capturing && 'stop'))}
					data-capture=""
					{...control(true, {})}
				>
					{app.capturing ? 'Stop capture' : 'Start capture'}
				</div>
			</Plane>
			<div className="sheen" />
		</div>
	);
}

/** In split view the phone mirrors the desktop, so only the desktop needs to expose controls to screen readers. */
export function SkylogPhone({ app, active, android, focusable }: DeviceProps & { readonly android: boolean }) {
	return (
		<div
			aria-hidden={!focusable}
			aria-label={android ? 'Skylog on Android' : 'Skylog on iOS'}
			className={android ? 'dev phone android' : 'dev phone'}
			role="group"
		>
			<Plane active={active} className="p-window" layer="window">
				<div className="island" />
				<div className="status">
					<span>9:41</span>
					<svg fill="currentColor" height="10" viewBox="0 0 26 10" width="24">
						<rect height="4" rx=".8" width="3" x="0" y="6" />
						<rect height="6" rx=".8" width="3" x="4.5" y="4" />
						<rect height="8" rx=".8" width="3" x="9" y="2" />
						<rect fill="none" height="8" rx="2.2" stroke="currentColor" strokeWidth="1" width="10" x="16" y="1" />
						<rect height="5" rx="1" width="6" x="17.5" y="2.5" />
					</svg>
				</div>
			</Plane>
			<Plane active={active} className="p-shell" layer="shell">
				<span className="on">
					<svg viewBox="0 0 16 16">{icons.m42}</svg>
					Tonight
				</span>
				<span>
					<svg viewBox="0 0 16 16">{icons.calendar}</svg>
					Sessions
				</span>
				<span>
					<svg fill="none" stroke="currentColor" strokeWidth="1.4" viewBox="0 0 16 16">
						<circle cx="8" cy="8" r="2.2" />
						<path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M3.6 12.4 5 11M11 5l1.4-1.4" />
					</svg>
					Settings
				</span>
			</Plane>
			<Plane active={active} className="p-scroll" contains={['title', 'seg', 'list']} layer="scroll">
				<TargetTitle active={active} app={app} />
				<div {...part('seg', active, 'var(--l-control)', 'pills')} data-seg="">
					<Segments app={app} focusable={focusable} />
				</div>
				<SkyView short />
				<TonightList active={active} app={app} compact focusable={focusable} />
			</Plane>
			<Plane active={active} className="p-controls" contains={['button']}>
				<div
					{...part('button', active, 'var(--l-control)', cx('capsule', app.capturing && 'stop'))}
					data-capture=""
					{...control(focusable, {})}
				>
					{app.capturing ? 'Stop capture' : 'Start capture'}
				</div>
			</Plane>
		</div>
	);
}

export function SkylogWindows({ app, active }: DeviceProps) {
	return (
		<div aria-label="Skylog on Windows" className="dev winui" role="group">
			<Plane active={active} className="p-window" layer="window">
				<div className="w-caption">
					<svg aria-hidden="true" viewBox="0 0 16 16">
						{icons.m42}
					</svg>
					<span>Skylog</span>
					<svg aria-hidden="true" className="w-buttons" fill="none" stroke="currentColor" viewBox="0 0 138 12">
						<path d="M17 6h10" />
						<rect height="9" width="9" x="64.5" y="1.5" />
						<path d="m111 1 10 10m0-10-10 10" />
					</svg>
				</div>
			</Plane>
			<Plane active={active} className="p-shell" layer="shell">
				<span className="on">Tonight</span>
				<span>Sessions</span>
				<span>Settings</span>
			</Plane>
			<Plane active={active} className="p-scroll" contains={['title', 'seg', 'list']} layer="scroll">
				<TargetTitle active={active} app={app} />
				<div {...part('seg', active, 'var(--l-control)', 'pills')} data-seg="">
					<Segments app={app} focusable />
				</div>
				<SkyView short />
				<TonightList active={active} app={app} focusable />
			</Plane>
			<Plane active={active} className="p-controls" contains={['button', 'switch']}>
				<div
					{...part('button', active, 'var(--l-control)', cx('capsule', app.capturing && 'stop'))}
					data-capture=""
					{...control(true, {})}
				>
					{app.capturing ? 'Stop capture' : 'Start capture'}
				</div>
				<div {...part('switch', active, 'var(--l-control)', 'ctl')}>
					<div
						className={cx('switch', !app.tracking && 'off')}
						data-switch=""
						{...control(true, { checked: app.tracking, label: 'Track' })}
					/>
					<span>Track</span>
				</div>
			</Plane>
		</div>
	);
}

/** A seeded random number generator, so the stars are the same on the server and in the browser. */
function stars() {
	let seed = 11;
	const rand = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
	return Array.from({ length: 110 }, () => ({
		cx: (rand() * 480).toFixed(1),
		cy: (rand() * 176).toFixed(1),
		r: (rand() * rand() * 1.5 + 0.3).toFixed(2),
		opacity: (rand() * 0.6 + 0.25).toFixed(2),
	}));
}

/** The stars fill each window while the selected subject fits even the wide Windows chart. */
export function SkyDefs({ target }: { readonly target: TargetKey }) {
	return (
		<svg aria-hidden="true" height="0" style={{ position: 'absolute' }} width="0">
			<defs>
				<g id="sky">
					<g fill="#fff">
						{stars().map((star, index) => (
							// Every seventh star twinkles, each on its own beat.
							<circle
								className={index % 7 === 0 ? 'tw' : undefined}
								key={index}
								style={index % 7 === 0 ? { animationDelay: `${-((index * 0.37) % 4).toFixed(2)}s` } : undefined}
								{...star}
							/>
						))}
					</g>
				</g>
				<g id="sky-subject">
					<StarChart target={target} />
				</g>
			</defs>
		</svg>
	);
}
