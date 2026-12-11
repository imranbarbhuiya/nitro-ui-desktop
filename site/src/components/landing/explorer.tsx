import { useCallback, useEffect, useRef, useState } from 'react';

import { hues, layersByKey, tags } from './data';
import { captureFrames, SkyDefs, SkylogMac, SkylogPhone, SkylogWindows } from './skylog';

import type { LayerKey, TargetKey } from './data';
import type { SkylogState } from './skylog';
import type {
	Dispatch,
	FocusEvent as ReactFocusEvent,
	KeyboardEvent as ReactKeyboardEvent,
	PointerEvent as ReactPointerEvent,
	SetStateAction,
} from 'react';

interface Placed {
	tx: number;
	ty: number;
	tw: number;
	th: number;
	lx: number;
	ly: number;
	ax: number;
	ay: number;
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The drawn app's operable controls, in document order. Only the desktop device's take focus. */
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

/** The desktop device on the stage: the Mac, or the Windows preview in its place. */
export type Desktop = 'mac' | 'win';

interface ExplorerProps {
	readonly app: SkylogState;
	readonly onApp: Dispatch<SetStateAction<SkylogState>>;
	/** The parts to light up. With the layers together, each is outlined and tagged with the view it becomes. */
	readonly active: readonly LayerKey[];
	/** Fade the layers that aren't active, while they are apart. */
	readonly dim: boolean;
	/** Whether the layers should be apart. The stage animates to it. */
	readonly layered: boolean;
	readonly desktop: Desktop;
	readonly onDesktop: (desktop: Desktop) => void;
	/** The reader pressed the view switch. */
	readonly onLayered: (layered: boolean) => void;
	/** The reader picked a part, on a device or by its tag. */
	readonly onPick: (key: LayerKey) => void;
}

/**
 * The stage: Skylog on a desktop and an iPhone, drawn at real size, that comes apart into the layers each component
 * renders. Separation, orbit and tag placement run outside React state, frame by frame; the rest is React.
 */
export function Explorer({
	app,
	onApp: setApp,
	active,
	dim,
	layered,
	desktop,
	onDesktop,
	onLayered,
	onPick,
}: ExplorerProps) {
	const lastApp = useRef(app);
	const [turned, setTurned] = useState(false);

	const stageRef = useRef<HTMLDivElement>(null);
	const rigRef = useRef<HTMLDivElement>(null);
	const tagsRef = useRef<HTMLDivElement>(null);
	const wiresRef = useRef<SVGSVGElement>(null);
	const deviceTagRef = useRef<HTMLSpanElement>(null);
	const tagRefs = useRef(new Map<LayerKey, HTMLButtonElement>());
	const lineRefs = useRef(new Map<LayerKey, SVGGElement>());
	const geometry = useRef({ e: 0, yaw: 0, pitch: 0 });
	const animation = useRef(0);

	const placeTags = useCallback(() => {
		const stage = stageRef.current;
		const rig = rigRef.current;
		const tagLayer = tagsRef.current;
		if (!stage || !rig || !tagLayer || getComputedStyle(tagLayer).display === 'none') return;
		const box = stage.getBoundingClientRect();
		const together = geometry.current.e < 0.6;
		const placed = new Map<LayerKey, Placed>();
		for (const tag of tags) {
			const element = tagRefs.current.get(tag.key);
			const wire = lineRefs.current.get(tag.key);
			const anchor = rig.querySelector(`[data-anchor="${tag.key}"]`);
			// A part this device doesn't draw has no anchor, and so no tag.
			if (element) element.hidden = !anchor;
			if (wire) wire.style.display = anchor ? '' : 'none';
			if (!element || !anchor) continue;
			const a = anchor.getBoundingClientRect();
			const ax = a.left - box.left;
			const ay = a.top - box.top;
			const tw = element.offsetWidth;
			const th = element.offsetHeight;
			let tx: number;
			let ty: number;
			let lx: number;
			let ly: number;
			if (tag.dir === 'up') {
				tx = ax - tw / 2;
				ty = ay - (together ? 18 : (tag.off ?? 30)) - th;
				lx = ax;
				ly = ty + th;
			} else if (tag.dir === 'down') {
				tx = ax - tw / 2;
				ty = ay + (together ? 18 : 30);
				lx = ax;
				ly = ty;
			} else if (together) {
				// With the layers together the window fills the stage's width, so a side tag hangs below its corner.
				tx = ax + 10;
				ty = ay + 14;
				lx = ax + 10;
				ly = ty + th / 2;
			} else {
				tx = ax - 30 - tw;
				ty = ay - th / 2;
				lx = tx + tw;
				ly = ay;
			}
			tx = Math.max(4, Math.min(box.width - tw - 4, tx));
			ty = Math.max(4, Math.min(box.height - th - 4, ty));
			if (tag.dir === 'left' && !together) lx = tx + tw;
			placed.set(tag.key, { tx, ty, tw, th, lx, ly, ax, ay });
		}
		// The side tags share one column: push them apart so they never overlap.
		const side = tags
			.filter((tag) => tag.dir === 'left')
			.map((tag) => placed.get(tag.key))
			.filter((item): item is Placed => item !== undefined)
			.toSorted((a, b) => a.ty - b.ty);
		for (let index = 1; index < side.length; index++) {
			const previous = side[index - 1];
			const current = side[index];
			if (current.ty < previous.ty + previous.th + 6) current.ty = previous.ty + previous.th + 6;
		}
		for (const tag of tags) {
			const item = placed.get(tag.key);
			const element = tagRefs.current.get(tag.key);
			const wire = lineRefs.current.get(tag.key);
			if (!item || !element || !wire) continue;
			if (tag.dir === 'left') item.ly = item.ty + item.th / 2;
			element.style.transform = `translate(${item.tx.toFixed(1)}px,${item.ty.toFixed(1)}px)`;
			const [line, dot] = wire.children as unknown as [SVGLineElement, SVGCircleElement];
			line.setAttribute('x1', String(item.lx));
			line.setAttribute('y1', String(item.ly));
			line.setAttribute('x2', String(item.ax));
			line.setAttribute('y2', String(item.ay));
			dot.setAttribute('cx', String(item.ax));
			dot.setAttribute('cy', String(item.ay));
		}
		const deviceTag = deviceTagRef.current;
		const phone = rig.querySelector('[data-anchor="dev-phone"]');
		if (deviceTag && phone) {
			const a = phone.getBoundingClientRect();
			const x = Math.max(4, a.left - box.left - deviceTag.offsetWidth / 2);
			deviceTag.style.transform = `translate(${x.toFixed(1)}px,${(a.top - box.top + 22).toFixed(1)}px)`;
		}
	}, []);

	/** Fit the projected planes into the free part of the stage: 1:1 when they fit, never off the edge. */
	const layout = useCallback(() => {
		const stage = stageRef.current;
		const rig = rigRef.current;
		if (!stage || !rig) return;
		const { e, yaw, pitch } = geometry.current;
		const box = stage.getBoundingClientRect();
		const wide = box.width > 1_000;
		stage.style.setProperty('--e', e.toFixed(4));
		const region = wide
			? { x: e * 150, y: 6 + e * 48, w: box.width - e * 150 - 6, h: box.height - 12 - e * 64 }
			: { x: 6, y: 6, w: box.width - 12, h: box.height - 12 };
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
		const compose = (tx: number, ty: number, scale: number, withOrbit: boolean) => {
			rig.style.transform = `translate(${tx.toFixed(1)}px,${ty.toFixed(1)}px) scale(${scale.toFixed(4)}) rotateX(${(e * 55 + (withOrbit ? pitch : 0)).toFixed(2)}deg) rotateZ(${(e * -30 + (withOrbit ? yaw : 0)).toFixed(2)}deg)`;
		};
		compose(0, 0, 1, false);
		const natural = bounds();
		const scale = Math.min(1, region.w / natural.w, region.h / natural.h);
		compose(0, 0, scale, false);
		const scaled = bounds();
		const tx = centre.x - (scaled.x + scaled.w / 2);
		const ty = centre.y - (scaled.y + scaled.h / 2);
		compose(tx, ty, scale, true);
		stage.style.perspectiveOrigin = `${centre.x.toFixed(0)}px ${(centre.y - 120).toFixed(0)}px`;
		tagsRef.current?.classList.toggle('off', e < 0.6);
		wiresRef.current?.classList.toggle('off', e < 0.6);
		placeTags();
	}, [placeTags]);

	const animateTo = useCallback(
		(target: number, duration = 1_100) => {
			cancelAnimationFrame(animation.current);
			const rig = rigRef.current;
			const from = geometry.current.e;
			if (from === target) return;
			if (duration === 0 || reducedMotion()) {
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

	// The page decides whether the layers are apart: the story's steps open them, the code panel closes them.
	useEffect(() => {
		animateTo(layered ? 1 : 0);
	}, [layered, animateTo]);

	// Tags follow the planes while a selection lifts them.
	useEffect(() => {
		const until = performance.now() + 450;
		let frame = 0;
		const tick = () => {
			placeTags();
			if (performance.now() < until) frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
	}, [active, app, desktop, placeTags]);

	useEffect(() => {
		layout();
		const stage = stageRef.current;
		// The stage is sized by the page's layout, which changes at breakpoints and when its column does.
		const observer = new ResizeObserver(() => layout());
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

	// The other desktop has other planes: fit them.
	useEffect(() => {
		layout();
	}, [desktop, layout]);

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
		if (event.button !== 0 || (event.target as Element).closest('.tag, .stage-ui')) return;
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
		geometry.current.yaw = Math.max(-32, Math.min(32, current.yaw + dx * 0.22));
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
		if (current.moved || event.type === 'pointercancel') return;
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
		setTurned(false);
		const from = { ...geometry.current };
		if (reducedMotion()) {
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
			layout();
			if (t < 1) animation.current = requestAnimationFrame(step);
			else rigRef.current?.classList.remove('scrubbing');
		};
		animation.current = requestAnimationFrame(step);
	};

	const onTagKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, key: LayerKey) => {
		if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)) return;
		event.preventDefault();
		const keys = tags.filter((tag) => !tagRefs.current.get(tag.key)?.hidden && !tag.inner).map((tag) => tag.key);
		const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
		const next = keys[(keys.indexOf(key) + (forward ? 1 : keys.length - 1)) % keys.length];
		tagRefs.current.get(next)?.focus();
		onPick(next);
	};

	const Device = desktop === 'win' ? SkylogWindows : SkylogMac;
	return (
		<div className="explorer">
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
				<div
					className={`rig app skylog${active.length > 0 ? (dim ? ' dim' : ' peek') : ''}`}
					data-view={app.view}
					ref={rigRef}
				>
					{/* A lit drafting grid in the planes' own tilt: it shows only while the layers are apart. */}
					<div aria-hidden="true" className="floor" />
					<Device active={active} app={app} key={desktop} />
					<SkylogPhone active={active} app={app} />
				</div>
				<svg aria-hidden="true" className="wires off" ref={wiresRef}>
					{tags.map((tag) => (
						<g
							className={active.includes(tag.key) ? 'on' : undefined}
							data-inner={tag.inner ? '' : undefined}
							key={tag.key}
							ref={(node) => {
								if (node) lineRefs.current.set(tag.key, node);
							}}
						>
							<line stroke={hues[tag.key]} />
							<circle fill={hues[tag.key]} r="3" />
						</g>
					))}
				</svg>
				<div className="tags off" ref={tagsRef}>
					{tags.map((tag) => {
						const layer = layersByKey[tag.key];
						const becomes = layer[desktop];
						return (
							<button
								className={`tag ${tag.dir}${active.includes(tag.key) ? ' on' : ''}${tag.inner ? ' inner' : ''}`}
								key={tag.key}
								onClick={() => onPick(tag.key)}
								onKeyDown={(event) => onTagKeyDown(event, tag.key)}
								ref={(node) => {
									if (node) tagRefs.current.set(tag.key, node);
								}}
								style={{ '--hue': hues[tag.key] }}
								type="button"
							>
								<b className={layer.plain ? 'plain' : undefined}>{layer.name}</b>
								<span className={becomes.kind}>{becomes.text}</span>
								<span className="sr-only">{desktop === 'win' ? ' in the Windows preview' : ' on macOS'}</span>
							</button>
						);
					})}
					<span className="tag device" ref={deviceTagRef}>
						iOS, same src/
					</span>
				</div>
				<div className="stage-ui">
					<div aria-label="Desktop" className="switcher" role="group">
						<button aria-pressed={desktop === 'mac'} onClick={() => onDesktop('mac')} type="button">
							macOS
						</button>
						<button aria-pressed={desktop === 'win'} onClick={() => onDesktop('win')} type="button">
							Windows <i>preview</i>
						</button>
					</div>
					<div className="stage-ui-end">
						{turned ? (
							<button className="reset" onClick={resetView} type="button">
								Reset view
							</button>
						) : null}
						<div aria-label="Show Skylog as" className="switcher" role="group">
							<button aria-pressed={!layered} onClick={() => onLayered(false)} type="button">
								App
							</button>
							<button aria-pressed={layered} onClick={() => onLayered(true)} type="button">
								Layers
							</button>
						</div>
					</div>
				</div>
			</div>
			<p className="hint">
				{desktop === 'win'
					? 'The Windows target is a preview: windows, tabs, views, text, images, scrolling and gestures render today.'
					: 'Skylog is drawn here to show the mapping. Use its controls, or drag to turn it: both devices share one state.'}
			</p>
			<SkyDefs />
		</div>
	);
}
