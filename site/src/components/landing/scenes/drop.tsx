import { useRef, useState } from 'react';

import { cx, FileIcon, listPaths, reducedMotion, useLater, useRun, useScale, useWindows, Win } from './kit';

import type { SceneProps } from './kit';
import type { DragEvent, PointerEvent } from 'react';

const icons = [
	{ name: 'orion.md', x: 34, y: 34 },
	{ name: 'm42.png', x: 34, y: 128 },
	{ name: 'notes.txt', x: 34, y: 222 },
];

interface Drag {
	readonly name: string;
	readonly dx: number;
	readonly dy: number;
	/** Run's flight or a refused drop sliding home, animated by CSS over this many ms rather than by the pointer. */
	readonly ms?: number;
}

/** Files on the desk and an Import window whose drop view takes them, like `useDesktopInteraction` with `onDrop`. */
export default function DropScene({ log, runs }: SceneProps) {
	const scale = useScale();
	const later = useLater();
	const { windows, focus, move } = useWindows([{ id: 'import', title: 'Import', x: 222, y: 26, w: 392, h: 288 }]);
	const viewRef = useRef<HTMLDivElement>(null);
	const iconRefs = useRef(new Map<string, HTMLButtonElement>());
	const start = useRef<{ x: number; y: number; id: number } | null>(null);
	const [drag, setDrag] = useState<Drag>();
	const [over, setOver] = useState(false);
	const [imported, setImported] = useState<readonly string[]>([]);
	const [flash, setFlash] = useState<{ name: string; n: number }>();

	const importFiles = (names: readonly string[]) => {
		log(`onDrop → importFiles(${listPaths(names, 24)})`);
		setImported((list) => [...list, ...names.filter((name) => !list.includes(name))]);
		setFlash((value) => ({ name: names[0], n: (value?.n ?? 0) + 1 }));
	};
	const overView = (x: number, y: number) => {
		const box = viewRef.current?.getBoundingClientRect();
		return box !== undefined && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
	};

	const onPointerDown = (name: string, event: PointerEvent<HTMLButtonElement>) => {
		if (event.button !== 0 || drag?.ms) return;
		start.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
		event.currentTarget.setPointerCapture(event.pointerId);
		setDrag({ name, dx: 0, dy: 0 });
	};
	const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
		const origin = start.current;
		if (!origin || origin.id !== event.pointerId || !drag) return;
		setDrag({ name: drag.name, dx: (event.clientX - origin.x) / scale, dy: (event.clientY - origin.y) / scale });
		setOver(overView(event.clientX, event.clientY));
	};
	const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
		const origin = start.current;
		if (!origin || origin.id !== event.pointerId || !drag) return;
		start.current = null;
		setOver(false);
		if (overView(event.clientX, event.clientY)) {
			importFiles([drag.name]);
			setDrag(undefined);
			return;
		}
		// Dropped somewhere that doesn't take files: the drag image slides back to where it came from.
		setDrag({ name: drag.name, dx: 0, dy: 0, ms: 260 });
		later(() => setDrag(undefined), reducedMotion() ? 0 : 260);
	};

	useRun(runs, () => {
		const icon = iconRefs.current.get('orion.md')?.getBoundingClientRect();
		const view = viewRef.current?.getBoundingClientRect();
		if (!icon || !view || drag) return;
		const dx = (view.left + view.width / 2 - (icon.left + icon.width / 2)) / scale;
		const dy = (view.top + view.height / 2 - (icon.top + icon.height / 2)) / scale;
		setDrag({ name: 'orion.md', dx: 0, dy: 0, ms: 650 });
		requestAnimationFrame(() => setDrag({ name: 'orion.md', dx, dy, ms: 650 }));
		setOver(true);
		later(
			() => {
				importFiles(['orion.md']);
				setOver(false);
				setDrag(undefined);
			},
			reducedMotion() ? 0 : 700,
		);
	});

	// Files dragged in from the reader's own Finder: only their names are used, never their contents.
	const onDragOver = (event: DragEvent) => {
		event.preventDefault();
		event.dataTransfer.dropEffect = 'copy';
		setOver(true);
	};
	const onDrop = (event: DragEvent) => {
		event.preventDefault();
		setOver(false);
		const names = [...event.dataTransfer.files].map((file) => file.name);
		if (names.length > 0) importFiles(names);
	};
	const ignore = (event: DragEvent) => event.preventDefault();

	const window = windows.at(0);
	return (
		<div className="s-desk" onDragOver={ignore} onDrop={ignore}>
			{window ? (
				<Win front onFocus={() => focus(window.id)} onMove={(dx, dy) => move(window.id, dx, dy)} window={window}>
					<div className="s-drop-body">
						<div
							className={cx('s-drop-view', over && 'over')}
							onDragEnter={onDragOver}
							onDragLeave={() => setOver(false)}
							onDragOver={onDragOver}
							onDrop={onDrop}
							ref={viewRef}
						>
							<svg aria-hidden="true" height="26" viewBox="0 0 24 24" width="26">
								<path
									d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2"
									fill="none"
									stroke="currentColor"
									strokeLinecap="round"
									strokeLinejoin="round"
									strokeWidth="1.8"
								/>
							</svg>
							<span>{over ? 'Release to import' : 'Drag files here, from this desk or your Finder'}</span>
							<span className="s-drop-tip" role="tooltip">
								Drop files to import
							</span>
						</div>
						{imported.length === 0 ? (
							<p className="s-drop-none">Nothing imported yet.</p>
						) : (
							<ul className="s-drop-list">
								{imported.map((name) => (
									<li
										className={cx(flash?.name === name && 'flash')}
										key={flash?.name === name ? `${name}-${flash.n}` : name}
									>
										<FileIcon name={name} size={20} />
										<span>{name}</span>
										<small>Imported</small>
									</li>
								))}
							</ul>
						)}
					</div>
				</Win>
			) : null}
			{icons.map((icon) => (
				<button
					aria-label={`${icon.name}: press Enter to drop it on Import`}
					className={cx('s-drop-icon', drag?.name === icon.name && 'source')}
					key={icon.name}
					onClick={(event) => {
						// Keyboard users drop with Enter; a pointer drops by dragging.
						if (event.detail === 0) importFiles([icon.name]);
					}}
					onPointerCancel={onPointerUp}
					onPointerDown={(event) => onPointerDown(icon.name, event)}
					onPointerMove={onPointerMove}
					onPointerUp={onPointerUp}
					ref={(node) => {
						if (node) iconRefs.current.set(icon.name, node);
						else iconRefs.current.delete(icon.name);
					}}
					style={{ left: icon.x, top: icon.y }}
					type="button"
				>
					<FileIcon name={icon.name} size={44} />
					<span>{icon.name}</span>
				</button>
			))}
			{drag ? (
				<span
					aria-hidden="true"
					className={cx('s-drop-icon', 'ghost', over && 'over')}
					style={{
						left: icons.find((icon) => icon.name === drag.name)?.x,
						top: icons.find((icon) => icon.name === drag.name)?.y,
						transform: `translate(${drag.dx}px, ${drag.dy}px)`,
						transition:
							drag.ms && !reducedMotion() ? `transform ${drag.ms}ms cubic-bezier(0.3, 0.7, 0.2, 1)` : undefined,
					}}
				>
					<FileIcon name={drag.name} size={44} />
					<span>{drag.name}</span>
				</span>
			) : null}
		</div>
	);
}
