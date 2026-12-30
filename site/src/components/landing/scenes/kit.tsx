import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';

/** Every scene is drawn on a 640 × 340 desk and scaled to the frame's width. */
export const desk = { width: 640, height: 340 };

export interface SceneProps {
	/** Adds a line to the frame's log: what the code's callbacks would see. */
	readonly log: (line: string) => void;
	/** Goes up each time the reader presses Run; the scene plays the code next to it. Starts at 0. */
	readonly runs: number;
}

const ScaleContext = createContext(1);

export const useScale = () => useContext(ScaleContext);

export const ScaleProvider = ScaleContext.Provider;

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ') || undefined;

/** Runs `effect` on each press of Run, not on mount. */
export function useRun(runs: number, effect: () => void) {
	const last = useRef(runs);
	const latest = useRef(effect);
	useEffect(() => {
		latest.current = effect;
	});
	useEffect(() => {
		if (runs === last.current) return;
		last.current = runs;
		latest.current();
	}, [runs]);
}

/** setTimeout that's cleared when the scene unmounts, so a Reset doesn't act on the next scene. */
export function useLater() {
	const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
	useEffect(() => {
		const pending = timers.current;
		return () => {
			for (const timer of pending) clearTimeout(timer);
		};
	}, []);
	return useCallback((run: () => void, ms: number) => {
		const timer = setTimeout(() => {
			timers.current.delete(timer);
			run();
		}, ms);
		timers.current.add(timer);
	}, []);
}

/** Drags something by a handle in desk units, whatever the frame's scale. Clicks without movement pass through. */
export function useDrag(onMove: (dx: number, dy: number) => void, onEnd?: (moved: boolean) => void) {
	const scale = useScale();
	const start = useRef<{ x: number; y: number; id: number; moved: boolean } | null>(null);
	const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
		if (event.button !== 0 || (event.target as Element).closest('button, input, [data-nodrag]')) return;
		start.current = { x: event.clientX, y: event.clientY, id: event.pointerId, moved: false };
		event.currentTarget.setPointerCapture(event.pointerId);
	};
	const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
		const current = start.current;
		if (!current || current.id !== event.pointerId) return;
		const dx = (event.clientX - current.x) / scale;
		const dy = (event.clientY - current.y) / scale;
		if (!current.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
		current.moved = true;
		current.x = event.clientX;
		current.y = event.clientY;
		onMove(dx, dy);
	};
	const onPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
		const current = start.current;
		if (!current || current.id !== event.pointerId) return;
		start.current = null;
		onEnd?.(current.moved);
	};
	return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp };
}

export interface WindowState {
	readonly id: string;
	readonly title: string;
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
}

/** A desk's windows in a stable order, each with its place in the stack as `z`. */
export function useWindows(initial: readonly WindowState[]) {
	const [windows, setWindows] = useState(initial);
	// Front-most last. Kept apart from `windows` so bringing one forward doesn't move its DOM node: a node moved
	// during pointerdown loses the click that started it.
	const [stack, setStack] = useState(() => initial.map((item) => item.id));
	const focus = useCallback((id: string) => {
		setStack((ids) => (ids.at(-1) === id ? ids : [...ids.filter((item) => item !== id), id]));
	}, []);
	const move = useCallback((id: string, dx: number, dy: number) => {
		setWindows((list) =>
			list.map((item) =>
				item.id === id
					? {
							...item,
							x: Math.max(-item.w + 60, Math.min(desk.width - 60, item.x + dx)),
							y: Math.max(0, Math.min(desk.height - 30, item.y + dy)),
						}
					: item,
			),
		);
	}, []);
	const open = useCallback((window: WindowState) => {
		setWindows((list) => [...list.filter((item) => item.id !== window.id), window]);
		setStack((ids) => [...ids.filter((item) => item !== window.id), window.id]);
	}, []);
	const close = useCallback((id: string) => {
		setWindows((list) => list.filter((item) => item.id !== id));
		setStack((ids) => ids.filter((item) => item !== id));
	}, []);
	return {
		windows: windows.map((item) => ({ ...item, z: stack.indexOf(item.id) + 1 })),
		front: stack.at(-1),
		focus,
		move,
		open,
		close,
	};
}

/** The traffic lights. Only close does something, in a window that can be closed; the others are drawn. */
export function Lights({ onClose, label }: { readonly onClose?: () => void; readonly label: string }) {
	return (
		<span className="s-lights">
			{onClose ? (
				<button aria-label={`Close ${label}`} className="s-close" data-nodrag onClick={onClose} type="button" />
			) : (
				<span />
			)}
			<span />
			<span />
		</span>
	);
}

/** A Mac window: drag it by its title bar, click it to bring it to the front. */
export function Win({
	window,
	front,
	onFocus,
	onMove,
	onClose,
	toolbar,
	className,
	children,
}: {
	readonly window: WindowState & { readonly z?: number };
	readonly front: boolean;
	readonly onFocus: () => void;
	readonly onMove: (dx: number, dy: number) => void;
	readonly onClose?: () => void;
	/** Replaces the plain title bar, for windows with a unified toolbar. */
	readonly toolbar?: ReactNode;
	readonly className?: string;
	readonly children?: ReactNode;
}) {
	const drag = useDrag(onMove);
	return (
		<section
			aria-label={window.title}
			className={cx('s-win', front && 'front', className)}
			onPointerDownCapture={onFocus}
			style={{ left: window.x, top: window.y, width: window.w, height: window.h, zIndex: window.z }}
		>
			<header className="s-titlebar" {...drag}>
				<Lights label={window.title} onClose={onClose} />
				{toolbar ?? <span className="s-title">{window.title}</span>}
			</header>
			<div className="s-body">{children}</div>
		</section>
	);
}

/** The night sky Skylog shows; the hero draws it once for the whole page. */
export function Sky() {
	return (
		<svg aria-hidden="true" className="s-sky" preserveAspectRatio="xMidYMid slice" viewBox="0 0 480 200">
			<use href="#sky" />
		</svg>
	);
}

/** The macOS menu bar across the top of the desk. `children` go on the left after the app name, `extras` on the right. */
export function MenuBar({
	app = 'Skylog',
	children,
	extras,
}: {
	readonly app?: string;
	readonly children?: ReactNode;
	readonly extras?: ReactNode;
}) {
	return (
		<div className="s-menubar">
			<span aria-hidden="true" className="s-apple" />
			<b>{app}</b>
			{children}
			<span className="s-extras">
				{extras}
				<span>Tue 21:30</span>
			</span>
		</div>
	);
}

const extensionColors: Record<string, string> = {
	md: '#4f7fe8',
	markdown: '#4f7fe8',
	txt: '#8e8e93',
	png: '#d9783a',
	pdf: '#d84a40',
};

/** A document icon with its extension on a coloured band. */
export function FileIcon({ name, size = 30 }: { readonly name: string; readonly size?: number }) {
	const extension = name.split('.').at(-1) ?? '';
	const label = extension.length > 4 ? extension.slice(0, 2) : extension;
	return (
		<svg aria-hidden="true" className="s-file-icon" height={size} viewBox="0 0 24 30" width={(size * 24) / 30}>
			<path d="M3 1h12l6 6v21a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1z" fill="#f4f4f6" stroke="#c9c9cf" />
			<path d="M15 1v5a1 1 0 0 0 1 1h5" fill="#dcdce2" stroke="#c9c9cf" />
			<rect fill={extensionColors[extension] ?? '#8e8e93'} height="8" rx="1.5" width="18" x="3" y="18" />
			<text fill="#fff" fontFamily="inherit" fontSize="6" fontWeight="700" textAnchor="middle" x="12" y="24.2">
				{label.toUpperCase()}
			</text>
		</svg>
	);
}

/** Keeps a list of paths within a log line. */
export function listPaths(paths: readonly string[], room = 30) {
	const shown: string[] = [];
	for (const path of paths) {
		const next = [...shown, `'${path}'`].join(', ');
		if (next.length > room && shown.length > 0) return `[${shown.join(', ')}, …]`;
		shown.push(`'${path}'`);
	}
	return `[${shown.join(', ')}]`;
}
