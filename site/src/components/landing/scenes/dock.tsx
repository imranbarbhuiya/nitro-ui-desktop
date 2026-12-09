import { useEffect, useRef, useState } from 'react';

import { cx, MenuBar, reducedMotion, useRun, useScale } from './kit';

import type { SceneProps } from './kit';
import type {
	KeyboardEvent as ReactKeyboardEvent,
	MouseEvent as ReactMouseEvent,
	PointerEvent as ReactPointerEvent,
	ReactNode,
} from 'react';

const base = 40;
const grow = 20;
const gap = 6;

type IconKey = 'finder' | 'safari' | 'mail' | 'notes' | 'skylog' | 'trash';

const icons: readonly { key: IconKey; name: string; running?: boolean }[] = [
	{ key: 'finder', name: 'Finder', running: true },
	{ key: 'safari', name: 'Safari' },
	{ key: 'mail', name: 'Mail' },
	{ key: 'notes', name: 'Notes' },
	{ key: 'skylog', name: 'Skylog', running: true },
	{ key: 'trash', name: 'Trash' },
];

/** The separator sits before the Trash, as in the real Dock. */
const separatorBefore: IconKey = 'trash';
const separator = 13;

/** Each icon's centre in the resting Dock, measured from the Dock's centre. */
const offsets = (() => {
	const widths = icons.flatMap((icon) => (icon.key === separatorBefore ? [separator, base] : [base]));
	const total = widths.reduce((sum, width) => sum + width, 0) + gap * (widths.length - 1);
	let x = -total / 2;
	const centres: number[] = [];
	for (const [index, width] of widths.entries()) {
		if (width === base) centres.push(x + width / 2);
		x += width + (index < widths.length - 1 ? gap : 0);
	}
	return centres;
})();

function Glyph({ icon }: { readonly icon: IconKey }): ReactNode {
	switch (icon) {
		case 'finder':
			return (
				<svg viewBox="0 0 40 40">
					<rect fill="#e8f1fd" height="40" rx="9" width="40" />
					<path d="M0 9a9 9 0 0 1 9-9h12q-4 10-3 22h4q-1 8 1 18H9a9 9 0 0 1-9-9Z" fill="#2f86f6" />
					<path d="M11 13v4M28 13v4" stroke="#123" strokeLinecap="round" strokeWidth="2" />
					<path d="M10 27q10 6 20 0" fill="none" stroke="#123" strokeLinecap="round" strokeWidth="2" />
				</svg>
			);
		case 'safari':
			return (
				<svg viewBox="0 0 40 40">
					<rect fill="#f4f6f8" height="40" rx="9" width="40" />
					<circle cx="20" cy="20" fill="#1e8cf0" r="15" />
					<circle cx="20" cy="20" fill="none" r="12.5" stroke="#fff" strokeDasharray="1 2.2" strokeOpacity=".8" />
					<path d="M20 20 27 13 22 22Z" fill="#ff3b30" />
					<path d="M20 20 13 27 18 18Z" fill="#fff" />
				</svg>
			);
		case 'mail':
			return (
				<svg viewBox="0 0 40 40">
					<defs>
						<linearGradient id="s-dock-mail" x1="0" x2="0" y1="0" y2="1">
							<stop offset="0" stopColor="#5ab0ff" />
							<stop offset="1" stopColor="#1468e8" />
						</linearGradient>
					</defs>
					<rect fill="url(#s-dock-mail)" height="40" rx="9" width="40" />
					<rect fill="#fff" height="17" rx="2" width="24" x="8" y="12" />
					<path d="M8.5 13 20 22l11.5-9" fill="none" stroke="#7aa9e6" strokeWidth="1.6" />
				</svg>
			);
		case 'notes':
			return (
				<svg viewBox="0 0 40 40">
					<rect fill="#fffdf4" height="40" rx="9" width="40" />
					<path d="M0 9a9 9 0 0 1 9-9h22a9 9 0 0 1 9 9v3H0Z" fill="#f8c83a" />
					<path d="M7 19h26M7 25h26M7 31h18" stroke="#d6d2c4" strokeWidth="1.4" />
				</svg>
			);
		case 'skylog':
			return <img alt="" draggable={false} height={40} src="/favicon.svg" width={40} />;
		default:
			return (
				<svg viewBox="0 0 40 40">
					<path d="M10 11h20l-2 24H12Z" fill="rgba(255,255,255,.28)" stroke="rgba(255,255,255,.65)" strokeWidth="1.2" />
					<path d="M8 11h24" stroke="rgba(255,255,255,.8)" strokeLinecap="round" strokeWidth="1.6" />
					<path d="M16 15v16M20 15v16M24 15v16" stroke="rgba(255,255,255,.4)" />
				</svg>
			);
	}
}

/** Run sets the badge; click Skylog to bounce it, right-click it for its Dock menu, drop orion.md on it to open it. */
export default function DockScene({ log, runs }: SceneProps) {
	const scale = useScale();
	const dockRef = useRef<HTMLDivElement>(null);
	const skylogRef = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLDivElement>(null);
	const longPress = useRef<ReturnType<typeof setTimeout>>(undefined);
	const suppressClick = useRef(false);
	const [pointer, setPointer] = useState<number>();
	const [badge, setBadge] = useState('');
	const [badgeKey, setBadgeKey] = useState(0);
	const [bounce, setBounce] = useState(0);
	const [menu, setMenu] = useState(false);
	const [atLogin, setAtLogin] = useState(false);
	const [doc, setDoc] = useState({ dx: 0, dy: 0, dragging: false, over: false });
	const docDrag = useRef<{ x: number; y: number; id: number; moved: boolean } | null>(null);

	useRun(runs, () => {
		setBadge('3');
		setBadgeKey((value) => value + 1);
		log("setDockBadge('3')");
	});

	const bounceSkylog = () => {
		if (!reducedMotion()) setBounce((value) => value + 1);
	};

	useEffect(() => {
		if (!menu) return;
		menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return;
			setMenu(false);
			skylogRef.current?.focus({ preventScroll: true });
		};
		const onDown = (event: PointerEvent) => {
			if (!menuRef.current?.contains(event.target as Node)) setMenu(false);
		};
		addEventListener('keydown', onKey);
		addEventListener('pointerdown', onDown, true);
		return () => {
			removeEventListener('keydown', onKey);
			removeEventListener('pointerdown', onDown, true);
		};
	}, [menu]);

	const sizes = offsets.map((offset) => {
		if (pointer === undefined) return base;
		const distance = Math.abs(pointer - offset) / 95;
		return base + grow * Math.max(0, 1 - distance * distance);
	});

	const onDockMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.pointerType !== 'mouse' || reducedMotion() || !dockRef.current) return;
		const box = dockRef.current.getBoundingClientRect();
		setPointer((event.clientX - (box.left + box.width / 2)) / scale);
	};

	const toggleAtLogin = () => {
		const next = !atLogin;
		setAtLogin(next);
		setMenu(false);
		log(`setLaunchAtLogin(${next}) → true`);
	};

	const overSkylog = (x: number, y: number) => {
		const box = skylogRef.current?.getBoundingClientRect();
		return box !== undefined && x >= box.left && x <= box.right && y >= box.top - 8 && y <= box.bottom;
	};

	const openDoc = () => {
		log("onOpenFiles(['orion.md'])");
		bounceSkylog();
	};

	const docHandlers = {
		onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
			if (event.button !== 0) return;
			docDrag.current = { x: event.clientX, y: event.clientY, id: event.pointerId, moved: false };
			event.currentTarget.setPointerCapture(event.pointerId);
		},
		onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => {
			const drag = docDrag.current;
			if (!drag || drag.id !== event.pointerId) return;
			const dx = (event.clientX - drag.x) / scale;
			const dy = (event.clientY - drag.y) / scale;
			if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
			drag.moved = true;
			setDoc({ dx, dy, dragging: true, over: overSkylog(event.clientX, event.clientY) });
		},
		onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => {
			const drag = docDrag.current;
			if (!drag || drag.id !== event.pointerId) return;
			docDrag.current = null;
			if (drag.moved && overSkylog(event.clientX, event.clientY)) openDoc();
			setDoc({ dx: 0, dy: 0, dragging: false, over: false });
		},
		onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => {
			if (event.key === 'Enter') openDoc();
		},
	};

	const skylogHandlers = {
		onClick: () => {
			if (suppressClick.current) {
				suppressClick.current = false;
				return;
			}
			bounceSkylog();
		},
		onContextMenu: (event: ReactMouseEvent) => {
			event.preventDefault();
			setMenu(true);
		},
		onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
			if (event.pointerType === 'mouse') return;
			clearTimeout(longPress.current);
			longPress.current = setTimeout(() => {
				suppressClick.current = true;
				setMenu(true);
			}, 500);
		},
		onPointerUp: () => clearTimeout(longPress.current),
		onPointerCancel: () => clearTimeout(longPress.current),
	};

	return (
		<div className="s-desk s-dock">
			<MenuBar app="Finder">
				<span>File</span>
				<span>Edit</span>
				<span>View</span>
				<span>Go</span>
			</MenuBar>
			<button
				aria-label="orion.md"
				className={cx('s-dock-doc', doc.dragging && 'dragging')}
				style={{ transform: `translate(${doc.dx}px, ${doc.dy}px)` }}
				type="button"
				{...docHandlers}
			>
				<svg aria-hidden="true" viewBox="0 0 36 44">
					<path d="M3 2h21l9 9v31H3Z" fill="#f7f7f8" stroke="#c9cbd1" />
					<path d="M24 2v9h9" fill="#e6e7ea" stroke="#c9cbd1" />
					<path d="M9 20h18M9 25h18M9 30h12" stroke="#a6abb5" strokeWidth="1.4" />
					<text fill="#6a7180" fontFamily="sans-serif" fontSize="6.5" fontWeight="700" x="9" y="39">
						MD
					</text>
				</svg>
				<span>orion.md</span>
			</button>
			<div className="s-dock-bar" onPointerLeave={() => setPointer(undefined)} onPointerMove={onDockMove} ref={dockRef}>
				{icons.map((icon, index) => (
					<div className="s-dock-slot" key={icon.key}>
						{icon.key === separatorBefore ? <span aria-hidden="true" className="s-dock-sep" /> : null}
						<div className="s-dock-item" style={{ width: sizes[index], height: sizes[index] }}>
							{icon.key === 'skylog' ? (
								<>
									<button
										aria-haspopup="menu"
										aria-label="Skylog"
										className={cx('s-dock-icon', doc.over && 'over')}
										ref={skylogRef}
										type="button"
										{...skylogHandlers}
									>
										<span className={cx('s-dock-jump', bounce > 0 && 'go')} key={bounce}>
											<Glyph icon="skylog" />
										</span>
										{badge ? (
											<span className="s-dock-badge" key={badgeKey}>
												{badge}
											</span>
										) : null}
									</button>
									{menu ? (
										<div aria-label="Skylog" className="s-dock-menu" ref={menuRef} role="menu">
											<button aria-checked={atLogin} onClick={toggleAtLogin} role="menuitemcheckbox" type="button">
												<span aria-hidden="true">{atLogin ? '✓' : ''}</span>
												Open at Login
											</button>
											<hr />
											<button onClick={() => setMenu(false)} role="menuitem" type="button">
												<span aria-hidden="true" />
												Show All Windows
											</button>
											<button onClick={() => setMenu(false)} role="menuitem" type="button">
												<span aria-hidden="true" />
												Hide
											</button>
										</div>
									) : null}
								</>
							) : (
								<span aria-label={icon.name} className="s-dock-icon" role="img">
									<Glyph icon={icon.key} />
								</span>
							)}
							<span aria-hidden="true" className="s-dock-name">
								{icon.name}
							</span>
							{icon.running ? <span aria-hidden="true" className="s-dock-dot" /> : null}
						</div>
					</div>
				))}
			</div>
		</div>
	);
}
