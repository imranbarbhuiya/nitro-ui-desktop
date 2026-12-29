import { Layers, RotateCcw, Monitor, Smartphone, Link2, Orbit } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Scenery } from './hero';
import { captureFrames, SkyDefs, SkylogMac, SkylogPhone, SkylogWindows } from './skylog';

import type { LayerKey, TargetKey } from './data';
import type { SkylogState } from './skylog';
import type { Device } from '@/lib/devices';
import type {
	Dispatch,
	FocusEvent as ReactFocusEvent,
	KeyboardEvent as ReactKeyboardEvent,
	PointerEvent as ReactPointerEvent,
	SetStateAction,
} from 'react';

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The drawn app's operable controls, in document order. Only one device takes focus at a time. */
function appControls(rig: HTMLElement | null) {
	return [...(rig?.querySelectorAll<HTMLElement>('[role="button"], [role="switch"]') ?? [])];
}

/** The drawn parts that show each piece of Skylog's state, on both devices. */
function shownBy(app: SkylogState, change: keyof SkylogState) {
	switch (change) {
		case 'view':
			return `[data-seg] > [data-index="${app.view}"]`;
		case 'target':
			return `[data-target="${app.target}"], .m-title b, .tb-title b`;
		case 'tracking':
			return '[data-switch]';
		default:
			return '[data-capture]';
	}
}

export type Desktop = 'mac' | 'win';
export type Mobile = 'ios' | 'android';
/** `desktop` and `mobile` keep the last choice of each kind, for the view that shows both; `device` is the latest. */
export interface PlatformSelection {
	readonly desktop: Desktop;
	readonly mobile: Mobile;
	readonly device: Device;
	readonly onSelect: (device: Device) => void;
}

interface ExplorerProps extends PlatformSelection {
	readonly app: SkylogState;
	readonly onApp: Dispatch<SetStateAction<SkylogState>>;
	readonly active?: LayerKey;
	readonly layered: boolean;

	/** The reader pressed the view switch. */
	readonly onLayered: (layered: boolean) => void;
	/** The reader picked a part, on a device. */
	readonly onPick: (key: LayerKey) => void;
}

/**
 * The stage: Skylog on a desktop and a phone, drawn at real size, that comes apart into the layers each component
 * renders. Separation and orbit run outside React state, frame by frame; the rest is React.
 */
export function Explorer({
	app,
	onApp: setApp,
	active,
	desktop,
	mobile,
	device,
	onSelect,
	layered,
	onLayered,
	onPick,
}: ExplorerProps) {
	const lastApp = useRef(app);
	const [compact, setCompact] = useState(false);
	const phoneOnly = compact && device === mobile;
	const highlighted = active ? [active] : [];

	const [turned, setTurned] = useState(false);

	const stageRef = useRef<HTMLDivElement>(null);
	const rigRef = useRef<HTMLDivElement>(null);
	const geometry = useRef({ e: 0, yaw: 0, pitch: 0 });
	const animation = useRef(0);

	/** Fit the projected planes into the free part of the stage: 1:1 when they fit, never off the edge. */
	const layout = useCallback(() => {
		const stage = stageRef.current;
		const rig = rigRef.current;
		if (!stage || !rig) return;
		const { e, yaw, pitch } = geometry.current;
		const box = stage.getBoundingClientRect();
		stage.style.setProperty('--e', e.toFixed(4));
		const inset = Math.min(box.width * 0.045, 34);
		const region = { x: inset, y: 10, w: box.width - 2 * inset, h: box.height - 20 };
		const centre = { x: region.x + region.w / 2, y: region.y + region.h / 2 };
		const planes = rig.querySelectorAll('.plane');
		const bounds = () => {
			let left = Infinity;
			let top = Infinity;
			let right = -Infinity;
			let bottom = -Infinity;
			for (const plane of planes) {
				const rect = plane.getBoundingClientRect();
				left = Math.min(left, rect.left);
				top = Math.min(top, rect.top);
				right = Math.max(right, rect.right);
				bottom = Math.max(bottom, rect.bottom);
			}
			return { x: left - box.left, y: top - box.top, w: right - left, h: bottom - top };
		};
		// Measure the rotated planes too, especially when only the phone is visible.
		const rotation = `rotateX(${(e * 55 + pitch).toFixed(2)}deg) rotateZ(${(e * -30 + yaw).toFixed(2)}deg)`;
		const compose = (tx: number, ty: number, scale: number) => {
			rig.style.transform = `translate(${tx.toFixed(1)}px,${ty.toFixed(1)}px) scale(${scale.toFixed(4)}) ${rotation}`;
		};
		compose(0, 0, 1);
		const natural = bounds();
		const scale = Math.min(1, region.w / natural.w, region.h / natural.h);
		compose(0, 0, scale);
		const scaled = bounds();
		const tx = centre.x - (scaled.x + scaled.w / 2);
		const ty = centre.y - (scaled.y + scaled.h / 2);
		compose(tx, ty, scale);
		stage.style.perspectiveOrigin = `${centre.x.toFixed(0)}px ${(centre.y - 120).toFixed(0)}px`;
	}, []);

	const animateTo = useCallback(
		(target: number, duration = 680) => {
			cancelAnimationFrame(animation.current);
			const rig = rigRef.current;
			const from = geometry.current.e;
			if (from === target) {
				rig?.classList.remove('scrubbing');
				return;
			}
			if (reducedMotion()) {
				geometry.current.e = target;
				layout();
				return;
			}
			const started = performance.now();
			rig?.classList.add('scrubbing');
			const step = (now: number) => {
				const t = Math.min(1, (now - started) / duration);
				geometry.current.e = from + (target - from) * easeInOut(t);
				layout();
				if (t < 1) animation.current = requestAnimationFrame(step);
				else rig?.classList.remove('scrubbing');
			};
			animation.current = requestAnimationFrame(step);
		},
		[layout],
	);

	useEffect(() => {
		animateTo(layered ? 1 : 0);
	}, [layered, animateTo]);

	useEffect(() => {
		layout();
		const stage = stageRef.current;
		// The stage is sized by the page's layout, which changes at breakpoints and when its column does.
		const observer = new ResizeObserver(([entry]) => {
			setCompact(entry.contentRect.width < 510);
			layout();
		});
		if (stage) observer.observe(stage);
		const fontsLoaded = async () => {
			await document.fonts.ready;
			layout();
		};
		void fontsLoaded();
		return () => {
			observer.disconnect();
			cancelAnimationFrame(animation.current);
		};
	}, [layout]);

	// Refit after moving between the single and paired device layouts.
	useEffect(() => {
		layout();
	}, [desktop, compact, phoneOnly, layout]);

	// The drawn app's controls are one tab stop: keep exactly one of them focusable with Tab.
	useEffect(() => {
		const controls = appControls(rigRef.current);
		if (controls.length > 0 && !controls.some((control) => control.tabIndex === 0)) controls[0].tabIndex = 0;
	});

	// A capture runs through its frames, then stops on its own.
	useEffect(() => {
		if (!app.capturing) return;
		const timer = setInterval(() => {
			setApp((state) =>
				state.frame >= captureFrames ? { ...state, capturing: false, frame: 0 } : { ...state, frame: state.frame + 1 },
			);
		}, 450);
		return () => clearInterval(timer);
	}, [app.capturing, setApp]);

	// Both devices read the same state: when it changes, the parts that show it flash on both at once.
	useEffect(() => {
		const before = lastApp.current;
		lastApp.current = app;
		const rig = rigRef.current;
		if (!rig || reducedMotion()) return;
		const changes = (['view', 'target', 'tracking', 'capturing'] as const).filter((key) => before[key] !== app[key]);
		const accent = getComputedStyle(rig).getPropertyValue('--accent').trim();
		for (const change of changes) {
			for (const element of rig.querySelectorAll(shownBy(app, change))) {
				element.animate(
					[
						{ borderRadius: '6px', boxShadow: `0 0 0 0 color-mix(in srgb, ${accent} 75%, transparent)` },
						{ borderRadius: '6px', boxShadow: `0 0 0 8px color-mix(in srgb, ${accent} 0%, transparent)` },
					],
					{ duration: 650, easing: 'ease-out' },
				);
			}
		}
	}, [app]);

	const drag = useRef<{ x: number; y: number; yaw: number; pitch: number; moved: boolean; id: number } | null>(null);

	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		const { yaw, pitch } = geometry.current;
		drag.current = { x: event.clientX, y: event.clientY, yaw, pitch, moved: false, id: event.pointerId };
	};

	/** A soft light on the Mac window follows a mouse pointer while the layers are together. */
	const moveSheen = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.pointerType !== 'mouse' || reducedMotion()) return;
		const sheen = rigRef.current?.querySelector<HTMLElement>('.sheen');
		if (!sheen) return;
		const box = sheen.getBoundingClientRect();
		sheen.style.setProperty('--mx', `${(((event.clientX - box.left) / box.width) * 100).toFixed(1)}%`);
		sheen.style.setProperty('--my', `${(((event.clientY - box.top) / box.height) * 100).toFixed(1)}%`);
		sheen.classList.add('on');
	};

	const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		moveSheen(event);
		const current = drag.current;
		if (!current || event.pointerId !== current.id) return;
		// Released outside the stage before the drag captured the pointer, so no pointerup arrived here.
		if (!current.moved && event.buttons === 0) {
			drag.current = null;
			return;
		}
		const dx = event.clientX - current.x;
		const dy = event.clientY - current.y;
		if (!current.moved && Math.abs(dx) + Math.abs(dy) < 5) return;
		if (!current.moved) {
			current.moved = true;
			cancelAnimationFrame(animation.current);
			event.currentTarget.setPointerCapture(event.pointerId);
			event.currentTarget.classList.add('dragging');
			rigRef.current?.classList.add('scrubbing');
			setTurned(true);
		}
		geometry.current.yaw = Math.max(-32, Math.min(32, current.yaw - dx * 0.22));
		geometry.current.pitch = Math.max(-22, Math.min(18, current.pitch - dy * 0.18));
		layout();
	};

	/** A click (not a drag) operates the app like a user would, and picks the part under the pointer. */
	const operate = (element: Element) => {
		const segment = element.closest<HTMLElement>('[data-seg] > span');
		if (segment) {
			setApp((state) => ({ ...state, view: Number(segment.dataset.index) }));
		} else if (element.closest('[data-target]')) {
			const target = element.closest<HTMLElement>('[data-target]')!.dataset.target as TargetKey;
			setApp((state) => ({ ...state, target }));
		} else if (element.closest('[data-switch]')) {
			setApp((state) => ({ ...state, tracking: !state.tracking }));
		} else if (element.closest('[data-capture]')) {
			setApp((state) => ({ ...state, capturing: !state.capturing, frame: state.capturing ? 0 : 1 }));
		}
		const part = element.closest<HTMLElement>('[data-key]');
		if (part) onPick(part.dataset.key as LayerKey);
	};

	const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
		const current = drag.current;
		if (!current || event.pointerId !== current.id) return;
		drag.current = null;
		event.currentTarget.classList.remove('dragging');
		rigRef.current?.classList.remove('scrubbing');
		if (current.moved) {
			animateTo(layered ? 1 : 0, 250);
			return;
		}
		if (event.type === 'pointercancel') return;
		const element = document.elementFromPoint(event.clientX, event.clientY);
		if (element && rigRef.current?.contains(element)) operate(element);
	};

	/**
	 * Enter or Space operates the focused control, the same way a click does. The arrow keys, Home and End move
	 * between the controls, which share one tab stop.
	 */
	const onStageKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		const controls = appControls(rigRef.current);
		const index = controls.indexOf(event.target as HTMLElement);
		if (index === -1) return;
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			operate(controls[index]);
			return;
		}
		const next = {
			ArrowRight: index + 1,
			ArrowDown: index + 1,
			ArrowLeft: index - 1,
			ArrowUp: index - 1,
			Home: 0,
			End: controls.length - 1,
		}[event.key];
		if (next === undefined) return;
		event.preventDefault();
		controls[(next + controls.length) % controls.length].focus();
	};

	/** The control that last had focus is the one Tab returns to. */
	const onStageFocus = (event: ReactFocusEvent<HTMLDivElement>) => {
		const controls = appControls(rigRef.current);
		if (!controls.includes(event.target)) return;
		for (const control of controls) control.tabIndex = control === event.target ? 0 : -1;
	};

	/** Turns the stage back to face the reader, over a few frames rather than in one. */
	const resetView = () => {
		const from = { ...geometry.current };
		if (reducedMotion()) {
			setTurned(false);
			geometry.current.yaw = 0;
			geometry.current.pitch = 0;
			layout();
			return;
		}
		cancelAnimationFrame(animation.current);
		const started = performance.now();
		rigRef.current?.classList.add('scrubbing');
		const step = (now: number) => {
			const t = easeInOut(Math.min(1, (now - started) / 450));
			geometry.current.yaw = from.yaw * (1 - t);
			geometry.current.pitch = from.pitch * (1 - t);
			geometry.current.e = from.e + ((layered ? 1 : 0) - from.e) * t;
			layout();
			if (t < 1) animation.current = requestAnimationFrame(step);
			else {
				rigRef.current?.classList.remove('scrubbing');
				// Only now: pressing Layers stops this animation halfway, and the view can still be reset then.
				setTurned(false);
			}
		};
		animation.current = requestAnimationFrame(step);
	};

	const DesktopApp = desktop === 'win' ? SkylogWindows : SkylogMac;
	return (
		<div className="explorer">
			<Scenery sky="Night" />
			<div className="stage-ui">
				<span className="demo-name">
					<svg aria-hidden="true" height={26} viewBox="0 0 24 24" width={26}>
						<path d="M9 2h2v5h2v2h5v2h-5v2h-2v5H9v-5H7v-2H2V9h5V7h2Z" fill="#ffdd93" />
						<path d="M18 1h2v2h2v2h-2v2h-2V5h-2V3h2Zm-1 13h2v3h3v2h-3v3h-2v-3h-3v-2h3Z" fill="#a8dfff" />
					</svg>{' '}
					Skylog
				</span>
				{turned ? (
					<button aria-label="Reset view" className="reset" onClick={resetView} title="Reset view" type="button">
						<RotateCcw size={16} />
					</button>
				) : null}
				<button aria-pressed={layered} className="layer-toggle" onClick={() => onLayered(!layered)} type="button">
					<Layers aria-hidden="true" size={16} /> Layers
				</button>
			</div>
			<div
				className="stage"
				onFocus={onStageFocus}
				onKeyDown={onStageKeyDown}
				onPointerCancel={onPointerEnd}
				onPointerDown={onPointerDown}
				onPointerLeave={() => rigRef.current?.querySelector('.sheen')?.classList.remove('on')}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerEnd}
				ref={stageRef}
			>
				<div className={active ? 'rig app skylog peek' : 'rig app skylog'} data-view={app.view} ref={rigRef}>
					<div aria-hidden="true" className="floor" />
					{phoneOnly ? null : <DesktopApp active={highlighted} app={app} key={desktop} />}
					{compact && !phoneOnly ? null : (
						<SkylogPhone active={highlighted} android={mobile === 'android'} app={app} focusable={phoneOnly} />
					)}
				</div>
			</div>
			<div className="device-controls">
				<div aria-label="Desktop" className="switcher" role="group">
					<Monitor aria-hidden="true" size={17} />
					<button
						aria-pressed={compact ? device === 'mac' : desktop === 'mac'}
						onClick={() => onSelect('mac')}
						type="button"
					>
						macOS
					</button>
					<button
						aria-pressed={compact ? device === 'win' : desktop === 'win'}
						onClick={() => onSelect('win')}
						type="button"
					>
						Windows
					</button>
				</div>
				{compact ? null : (
					<span aria-label="Shared state" className="sync-line" role="img">
						<Link2 size={19} />
					</span>
				)}
				<div aria-label="Mobile" className="switcher" role="group">
					<Smartphone aria-hidden="true" size={17} />
					<button
						aria-pressed={compact ? device === 'ios' : mobile === 'ios'}
						onClick={() => onSelect('ios')}
						type="button"
					>
						iOS
					</button>
					<button
						aria-pressed={compact ? device === 'android' : mobile === 'android'}
						onClick={() => onSelect('android')}
						type="button"
					>
						Android
					</button>
				</div>
			</div>
			<p className="hint">
				<Orbit aria-hidden="true" size={15} />
				Drag to rotate{compact ? '' : ' · Both screens share state'}
			</p>
			<SkyDefs target={app.target} />
		</div>
	);
}
