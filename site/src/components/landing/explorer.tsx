import { useCallback, useEffect, useRef, useState } from 'react';

import { hues, layers, layersByKey, tags } from './data';
import { captureFrames, SkyDefs, SkylogMac, SkylogPhone } from './skylog';
import { WindowsGhost } from './windows-ghost';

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

/** The drawn app's operable controls, in document order. Only the Mac's take focus. */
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

interface ExplorerProps {
	readonly app: SkylogState;
	readonly onApp: Dispatch<SetStateAction<SkylogState>>;
	/** A part the reader points at in the code panel: shown outlined even while the layers are together. */
	readonly preview?: LayerKey;
	readonly selected: LayerKey;
	readonly dim: boolean;
	readonly onSelect: (key: LayerKey, dim: boolean) => void;
	readonly onReset: () => void;
}

/**
 * The hero's stage: Skylog on a Mac and an iPhone, drawn at real size, that comes apart into the layers each
 * component renders. Separation, orbit and tag placement run outside React state, frame by frame; the rest is React.
 */
export function Explorer({
	app,
	onApp: setApp,
	preview,
	selected: chosen,
	dim: dimmed,
	onSelect,
	onReset,
}: ExplorerProps) {
	const selected = preview ?? chosen;
	const lastApp = useRef(app);
	const [layered, setLayered] = useState(false);
	const [windows, setWindows] = useState(false);

	const stageRef = useRef<HTMLDivElement>(null);
	const rigRef = useRef<HTMLDivElement>(null);
	const tagsRef = useRef<HTMLDivElement>(null);
	const wiresRef = useRef<SVGSVGElement>(null);
	const sliderRef = useRef<HTMLInputElement>(null);
	const deviceTagRef = useRef<HTMLSpanElement>(null);
	const windowsTagRef = useRef<HTMLSpanElement>(null);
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
		const placed = new Map<LayerKey, Placed>();
		for (const tag of tags) {
			const element = tagRefs.current.get(tag.key);
			const anchor = rig.querySelector(`[data-anchor="${tag.key}"]`);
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
				ty = ay - (tag.off ?? 30) - th;
				lx = ax;
				ly = ty + th;
			} else if (tag.dir === 'down') {
				tx = ax - tw / 2;
				ty = ay + 30;
				lx = ax;
				ly = ty;
			} else {
				tx = ax - 30 - tw;
				ty = ay - th / 2;
				lx = tx + tw;
				ly = ay;
			}
			tx = Math.max(4, Math.min(box.width - tw - 4, tx));
			ty = Math.max(4, Math.min(box.height - th - 4, ty));
			if (tag.dir === 'left') lx = tx + tw;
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
		for (const [deviceTag, name] of [
			[deviceTagRef.current, 'dev-phone'],
			[windowsTagRef.current, 'dev-win'],
		] as const) {
			const anchor = rig.querySelector(`[data-anchor="${name}"]`);
			if (!deviceTag || !anchor) continue;
			const a = anchor.getBoundingClientRect();
			// The phone's tag hangs below it; the Windows outline's sits above its far corner, clear of the side tags.
			const y = name === 'dev-win' ? a.top - box.top - deviceTag.offsetHeight - 12 : a.top - box.top + 22;
			const x = Math.max(4, a.left - box.left - deviceTag.offsetWidth / 2);
			deviceTag.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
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
		if (wiresRef.current) wiresRef.current.style.opacity = Math.max(0, (e - 0.5) * 2).toFixed(3);
		placeTags();
	}, [placeTags]);

	const syncControls = useCallback(() => {
		const { e } = geometry.current;
		setLayered(e >= 0.5);
		if (sliderRef.current) sliderRef.current.value = String(Math.round(e * 100));
	}, []);

	const animateTo = useCallback(
		(target: number, duration = 1_300) => {
			cancelAnimationFrame(animation.current);
			const rig = rigRef.current;
			if (duration === 0 || reducedMotion()) {
				geometry.current.e = target;
				layout();
				syncControls();
				return;
			}
			const from = geometry.current.e;
			const started = performance.now();
			rig?.classList.add('scrubbing');
			const step = (now: number) => {
				const t = Math.min(1, (now - started) / duration);
				geometry.current.e = from + (target - from) * easeInOut(t);
				layout();
				syncControls();
				if (t < 1) animation.current = requestAnimationFrame(step);
				else rig?.classList.remove('scrubbing');
			};
			animation.current = requestAnimationFrame(step);
		},
		[layout, syncControls],
	);

	// Until the reader takes the controls, scrolling drives the separation: the layers come apart as the stage
	// rises into view and close up again as it leaves. `intro` plays the opening once on wide screens.
	const scrollDriven = useRef(false);
	const intro = useRef(1);
	const introFrame = useRef(0);
	const scrubEnd = useRef<ReturnType<typeof setTimeout>>(undefined);

	const follow = useCallback(() => {
		const stage = stageRef.current;
		if (!scrollDriven.current || !stage) return;
		const rect = stage.getBoundingClientRect();
		const centre = (rect.top + rect.height / 2) / innerHeight;
		const clamp = (value: number) => Math.min(1, Math.max(0, value));
		const open = easeInOut(clamp((0.75 - centre) / 0.15));
		const close = easeInOut(clamp((centre + 0.1) / 0.35));
		const e = intro.current * open * close;
		if (Math.abs(e - geometry.current.e) < 0.001) return;
		geometry.current.e = e;
		rigRef.current?.classList.add('scrubbing');
		clearTimeout(scrubEnd.current);
		scrubEnd.current = setTimeout(() => rigRef.current?.classList.remove('scrubbing'), 200);
		layout();
		syncControls();
	}, [layout, syncControls]);

	/** The reader moved a control: scrolling no longer changes the separation. */
	const takeOver = useCallback(() => {
		scrollDriven.current = false;
		cancelAnimationFrame(introFrame.current);
	}, []);

	useEffect(() => {
		let frame = 0;
		const onScroll = () => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(follow);
		};
		addEventListener('scroll', onScroll, { passive: true });
		return () => {
			cancelAnimationFrame(frame);
			clearTimeout(scrubEnd.current);
			removeEventListener('scroll', onScroll);
		};
	}, [follow]);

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
	}, [selected, app, placeTags]);

	useEffect(() => {
		layout();
		syncControls();
		const onResize = () => layout();
		addEventListener('resize', onResize);
		const fontsLoaded = async () => {
			await document.fonts.ready;
			layout();
		};
		void fontsLoaded();
		// On a phone the layers are too small to read at first sight; start assembled and let scrolling open them.
		const phone = matchMedia('(max-width: 760px)').matches;
		let timer: ReturnType<typeof setTimeout> | undefined;
		if (reducedMotion()) {
			if (!phone) timer = setTimeout(() => animateTo(1), 600);
		} else {
			scrollDriven.current = true;
			intro.current = phone ? 1 : 0;
			follow();
			if (!phone) {
				timer = setTimeout(() => {
					const started = performance.now();
					const step = (now: number) => {
						const t = Math.min(1, (now - started) / 1_300);
						intro.current = easeInOut(t);
						follow();
						if (t < 1) introFrame.current = requestAnimationFrame(step);
					};
					introFrame.current = requestAnimationFrame(step);
				}, 600);
			}
		}
		return () => {
			clearTimeout(timer);
			cancelAnimationFrame(introFrame.current);
			cancelAnimationFrame(animation.current);
			removeEventListener('resize', onResize);
		};
	}, [layout, syncControls, animateTo, follow]);

	// The Windows outline widens the scene: fit it again.
	useEffect(() => {
		layout();
	}, [windows, layout]);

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
		if (event.button !== 0 || (event.target as Element).closest('.tag')) return;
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
			takeOver();
			event.currentTarget.setPointerCapture(event.pointerId);
			event.currentTarget.classList.add('dragging');
			rigRef.current?.classList.add('scrubbing');
		}
		geometry.current.yaw = Math.max(-32, Math.min(32, current.yaw + dx * 0.22));
		geometry.current.pitch = Math.max(-22, Math.min(18, current.pitch - dy * 0.18));
		layout();
	};

	/** A click (not a drag) operates the app like a user would, and selects the part under the pointer. */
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
		if (part) onSelect(part.dataset.key as LayerKey, geometry.current.e > 0.5);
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

	const setMode = (layers: boolean) => {
		takeOver();
		if (!layers) onSelect(chosen, false);
		animateTo(layers ? 1 : 0);
	};

	const reset = () => {
		takeOver();
		geometry.current.yaw = 0;
		geometry.current.pitch = 0;
		onReset();
		animateTo(1, 900);
	};

	const onTagKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, key: LayerKey) => {
		if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)) return;
		event.preventDefault();
		const keys = tags.map((tag) => tag.key);
		const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
		const next = keys[(keys.indexOf(key) + (forward ? 1 : keys.length - 1)) % keys.length];
		tagRefs.current.get(next)?.focus();
		onSelect(next, true);
	};

	return (
		<div className="explorer">
			<div className="bar">
				<div aria-label="Show Skylog as" className="switcher" role="group">
					<button aria-pressed={!layered} onClick={() => setMode(false)} type="button">
						Assembled
					</button>
					<button aria-pressed={layered} onClick={() => setMode(true)} type="button">
						Layers
					</button>
				</div>
				<label className="range">
					Separation
					<input
						defaultValue="0"
						max="100"
						min="0"
						onChange={() => rigRef.current?.classList.remove('scrubbing')}
						onInput={(event) => {
							takeOver();
							cancelAnimationFrame(animation.current);
							rigRef.current?.classList.add('scrubbing');
							geometry.current.e = Number(event.currentTarget.value) / 100;
							layout();
							setLayered(geometry.current.e >= 0.5);
						}}
						ref={sliderRef}
						type="range"
					/>
				</label>
				<button className="reset" onClick={reset} type="button">
					Reset view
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
				<div
					className={`rig app skylog${(preview ? layered : dimmed) ? ' dim' : ''}${preview ? ' peek' : ''}`}
					data-view={app.view}
					ref={rigRef}
				>
					{/* A lit drafting grid in the planes' own tilt: it shows only while the layers are apart. */}
					<div aria-hidden="true" className="floor" />
					{/* Drawn first, so it sits behind the Mac while the layers are together. */}
					{windows ? <WindowsGhost /> : null}
					<SkylogMac app={app} selected={selected} />
					<SkylogPhone app={app} selected={selected} />
				</div>
				<svg aria-hidden="true" className="wires" ref={wiresRef}>
					{tags.map((tag) => (
						<g
							className={selected === tag.key ? 'on' : undefined}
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
						return (
							<button
								aria-label={`${layer.name}, ${layer.mac.text} on macOS`}
								className={`tag ${tag.dir}${selected === tag.key ? ' on' : ''}`}
								key={tag.key}
								onClick={() => onSelect(tag.key, true)}
								onKeyDown={(event) => onTagKeyDown(event, tag.key)}
								ref={(node) => {
									if (node) tagRefs.current.set(tag.key, node);
								}}
								style={{ '--hue': hues[tag.key] }}
								type="button"
							>
								<b className={layer.plain ? 'plain' : undefined}>{layer.name}</b>
								<span>{layer.mac.text}</span>
							</button>
						);
					})}
					<span className="tag device" ref={deviceTagRef}>
						iOS, same src/
					</span>
					{windows ? (
						<span className="tag device" ref={windowsTagRef}>
							Windows, planned
						</span>
					) : null}
				</div>
			</div>
			<div className="stage-foot">
				<p className="hint">Drag to turn it. Use Skylog on either device, or select a layer.</p>
				<ul aria-label="Platforms" className="legend">
					<li>
						macOS <span>AppKit</span>
					</li>
					<li>
						iOS <span>UIKit</span>
					</li>
					<li>
						<button
							aria-label="Show where Windows will go. Windows is planned."
							aria-pressed={windows}
							className="planned"
							onClick={() => setWindows((shown) => !shown)}
							type="button"
						>
							Windows <span>Planned</span>
						</button>
					</li>
				</ul>
			</div>
			<ul aria-label="Parts of Skylog" className="chips">
				{layers.map((layer) => (
					<li key={layer.key}>
						<button
							aria-pressed={selected === layer.key}
							className={layer.plain ? 'plain' : undefined}
							onClick={() => onSelect(layer.key, true)}
							style={{ '--hue': hues[layer.key] }}
							type="button"
						>
							<i />
							{layer.name}
						</button>
					</li>
				))}
			</ul>
			<SkyDefs />
		</div>
	);
}
