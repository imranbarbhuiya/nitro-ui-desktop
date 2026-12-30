import { useCallback, useEffect, useRef, useState } from 'react';

import { cx, MenuBar, Sky, useLater, useRun, useScale, useWindows, Win } from './kit';

import type { SceneProps } from './kit';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';

/** A menu row; an empty object is a separator. */
export interface MenuEntry {
	readonly label?: string;
	readonly shortcut?: string;
	readonly disabled?: boolean;
	/** Set on an item that can be on or off. */
	readonly checked?: boolean;
	/** A quiet line of text, not an item. */
	readonly note?: boolean;
	readonly onSelect?: () => void;
}

/** Whether the reader is using this scene: the pointer is over it or focus is inside it. */
export function useEngaged(root: RefObject<HTMLElement | null>) {
	const over = useRef(false);
	const engaged = useCallback(() => over.current || Boolean(root.current?.contains(document.activeElement)), [root]);
	const pointer = {
		onPointerEnter: () => {
			over.current = true;
		},
		onPointerLeave: () => {
			over.current = false;
		},
	};
	return { engaged, pointer };
}

/** Closes an open menu on a click outside any menu, or on Escape. */
export function useDismiss(open: boolean, close: () => void) {
	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			if ((event.target as Element).closest('[data-menu], [data-menu-title]')) return;
			close();
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === 'Escape') close();
		};
		addEventListener('pointerdown', onPointerDown, true);
		addEventListener('keydown', onKeyDown);
		return () => {
			removeEventListener('pointerdown', onPointerDown, true);
			removeEventListener('keydown', onKeyDown);
		};
	}, [open, close]);
}

/** A macOS menu. Arrow keys move between items; Escape closes it and hands focus back. */
export function MenuPanel({
	items,
	onClose,
	autoFocus,
	className,
	style,
	label,
}: {
	readonly items: readonly MenuEntry[];
	/** `refocus` is true when the reader closed the menu from the keyboard. */
	readonly onClose: (refocus: boolean) => void;
	readonly autoFocus?: boolean;
	readonly className?: string;
	readonly style?: CSSProperties;
	readonly label: string;
}) {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!autoFocus) return;
		const first = ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
		first?.focus({ preventScroll: true });
		first?.scrollIntoView({ block: 'nearest' });
	}, [autoFocus]);
	const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			onClose(true);
			return;
		}
		if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
		event.preventDefault();
		const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
		const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
		const step = event.key === 'ArrowDown' ? 1 : -1;
		buttons[(index + step + buttons.length) % buttons.length]?.focus();
	};
	return (
		<div
			aria-label={label}
			className={cx('s-menus-menu', className)}
			data-menu
			onKeyDown={onKeyDown}
			ref={ref}
			role="menu"
			style={style}
		>
			{items.map((item, index) => {
				if (item.label === undefined) return <div className="s-menus-sep" key={index} role="separator" />;
				if (item.note) {
					return (
						<div className="s-menus-note" key={index}>
							{item.label}
						</div>
					);
				}
				return (
					<button
						aria-checked={item.checked}
						disabled={item.disabled}
						key={index}
						onClick={(event) => {
							item.onSelect?.();
							onClose(event.detail === 0);
						}}
						role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
						type="button"
					>
						<span aria-hidden="true" className="s-menus-check">
							{item.checked ? '✓' : ''}
						</span>
						<span className="s-menus-label">{item.label}</span>
						{item.shortcut ? <kbd>{item.shortcut}</kbd> : null}
					</button>
				);
			})}
		</div>
	);
}

const edit: MenuEntry[] = [
	{ label: 'Undo', shortcut: '⌘Z' },
	{ label: 'Redo', shortcut: '⇧⌘Z' },
	{},
	{ label: 'Cut', shortcut: '⌘X' },
	{ label: 'Copy', shortcut: '⌘C' },
	{ label: 'Paste', shortcut: '⌘V' },
	{ label: 'Delete' },
	{ label: 'Select All', shortcut: '⌘A' },
	{},
	{ label: 'Added because your menus have no Edit menu', note: true },
];

const view: MenuEntry[] = [
	{ label: 'Show Sidebar', shortcut: '⌃⌘S', checked: true },
	{ label: 'Enter Full Screen', shortcut: '⌃⌘F' },
];

const windowMenu: MenuEntry[] = [
	{ label: 'Minimize', shortcut: '⌘M' },
	{ label: 'Zoom' },
	{},
	{ label: 'Skylog', checked: true },
];

const context: MenuEntry[] = [{ label: 'Add to Tonight' }, { label: 'Copy Coordinates' }, {}, { label: 'Share…' }];

/**
 * Skylog's menu bar: Run sets the menus from the code (the app menu and File, plus the standard Edit menu that
 * `setApplicationMenu` adds after the app menu), and ⌘S then saves like the real shortcut.
 */
export default function MenusScene({ log, runs }: SceneProps) {
	const root = useRef<HTMLDivElement>(null);
	const scale = useScale();
	const later = useLater();
	const { engaged, pointer } = useEngaged(root);
	const [hasFile, setHasFile] = useState(false);
	const [fresh, setFresh] = useState(false);
	const [flash, setFlash] = useState(false);
	const [saved, setSaved] = useState(false);
	const [open, setOpen] = useState<string | null>(null);
	const [focusFirst, setFocusFirst] = useState(false);
	const [contextAt, setContextAt] = useState<{ x: number; y: number } | null>(null);
	const { windows, focus, move, close } = useWindows([{ id: 'main', title: 'Skylog', x: 120, y: 58, w: 400, h: 252 }]);

	const closeMenus = useCallback(() => {
		setOpen(null);
		setContextAt(null);
	}, []);
	useDismiss(open !== null || contextAt !== null, closeMenus);

	const save = useCallback(() => {
		setSaved(true);
		later(() => setSaved(false), 1_400);
	}, [later]);

	useRun(runs, () => {
		setHasFile(true);
		setFresh(true);
		later(() => setFresh(false), 900);
		log('setApplicationMenu([Skylog, File])');
	});

	useEffect(() => {
		if (!hasFile) return;
		const onKeyDown = (event: KeyboardEvent) => {
			const isSave = event.key.toLowerCase() === 's' && (event.metaKey || event.ctrlKey);
			if (!isSave || event.shiftKey || event.altKey || !engaged()) return;
			event.preventDefault();
			setOpen(null);
			setFlash(true);
			later(() => setFlash(false), 260);
			log('CmdOrCtrl+S → save()');
			save();
		};
		addEventListener('keydown', onKeyDown);
		return () => removeEventListener('keydown', onKeyDown);
	}, [hasFile, engaged, later, log, save]);

	const menus: Record<string, readonly MenuEntry[]> = {
		File: [
			{
				label: 'Save',
				shortcut: '⌘S',
				onSelect: () => {
					log('onClick → save()');
					save();
				},
			},
		],
		Edit: edit,
		View: view,
		Window: windowMenu,
	};
	// The menu bar is replaced by the one in the code, with Edit inserted after the app menu.
	const titles = hasFile ? ['Edit', 'File'] : ['Edit', 'View', 'Window'];

	const focusTitle = (name: string) =>
		root.current?.querySelector<HTMLButtonElement>(`[data-menu-title="${name}"]`)?.focus();

	const onTitleKey = (event: ReactKeyboardEvent<HTMLButtonElement>, name: string) => {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			setFocusFirst(true);
			setOpen(name);
		} else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
			event.preventDefault();
			const index = titles.indexOf(name) + (event.key === 'ArrowRight' ? 1 : -1);
			const next = titles[(index + titles.length) % titles.length];
			focusTitle(next);
			if (open) setOpen(next);
		}
	};

	return (
		<div className="s-desk s-menus" ref={root} {...pointer}>
			<MenuBar>
				{titles.map((name) => (
					<span className="s-menus-anchor" key={name}>
						<button
							aria-expanded={open === name}
							aria-haspopup="menu"
							className={cx(
								's-menus-title',
								open === name && 'open',
								name === 'File' && fresh && 'fresh',
								name === 'File' && flash && 'open',
							)}
							data-menu-title={name}
							onClick={(event) => {
								setContextAt(null);
								setFocusFirst(event.detail === 0);
								setOpen((current) => (current === name ? null : name));
							}}
							onKeyDown={(event) => onTitleKey(event, name)}
							onPointerEnter={() => {
								if (open && open !== name) setOpen(name);
							}}
							type="button"
						>
							{name}
						</button>
						{open === name ? (
							<MenuPanel
								autoFocus={focusFirst}
								items={menus[name]}
								label={name}
								onClose={(refocus) => {
									setOpen(null);
									if (refocus) focusTitle(name);
								}}
							/>
						) : null}
					</span>
				))}
			</MenuBar>
			{windows.map((window) => (
				<Win
					front
					key={window.id}
					onClose={() => close(window.id)}
					onFocus={() => focus(window.id)}
					onMove={(dx, dy) => move(window.id, dx, dy)}
					window={saved ? { ...window, title: 'Saved' } : window}
				>
					<div
						className="s-menus-body"
						onContextMenu={(event) => {
							event.preventDefault();
							const box = root.current?.getBoundingClientRect();
							if (!box) return;
							setOpen(null);
							setContextAt({
								x: Math.min(640 - 176, (event.clientX - box.left) / scale),
								y: Math.min(340 - 112, (event.clientY - box.top) / scale),
							});
						}}
					>
						<Sky />
						<span className="s-caption">Orion Nebula</span>
						<span className="s-menus-tip">Right-click for a context menu</span>
					</div>
				</Win>
			))}
			{contextAt ? (
				<MenuPanel
					className="s-menus-context"
					items={context}
					label="Context menu"
					onClose={() => setContextAt(null)}
					style={{ left: contextAt.x, top: contextAt.y }}
				/>
			) : null}
			{windows.length === 0 ? <p className="s-empty">No windows open. Press Reset.</p> : null}
		</div>
	);
}
