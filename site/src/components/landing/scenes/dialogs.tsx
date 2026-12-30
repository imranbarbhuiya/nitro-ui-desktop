import { useEffect, useRef, useState } from 'react';

import { cx, FileIcon, listPaths, useRun, useWindows, Win } from './kit';

import type { SceneProps } from './kit';
import type { KeyboardEvent, MouseEvent } from 'react';

const files = [
	{ name: 'orion.md', date: 'Today, 21:04' },
	{ name: 'andromeda.markdown', date: 'Yesterday' },
	{ name: 'session-12.md', date: '2 Dec' },
	{ name: 'notes.txt', date: '29 Nov' },
	{ name: 'm42.png', date: '28 Nov' },
] as const;

const allowed = (name: string) => /\.(md|markdown)$/.test(name);
const choosable: readonly string[] = files.filter((file) => allowed(file.name)).map((file) => file.name);

/** Skylog with an open panel that slides down as a sheet, filtered to Markdown, like `showOpenDialog` shows. */
export default function DialogsScene({ log, runs }: SceneProps) {
	const { windows, focus, move } = useWindows([{ id: 'main', title: 'Skylog', x: 110, y: 22, w: 420, h: 296 }]);
	const [sheet, setSheet] = useState(false);
	const [place, setPlace] = useState('Documents');
	const [selected, setSelected] = useState<readonly string[]>([]);
	const [anchor, setAnchor] = useState<string>();
	const [opened, setOpened] = useState<readonly string[]>([]);
	const [tab, setTab] = useState<string>();
	const openRef = useRef<HTMLButtonElement>(null);
	const sheetRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!sheet) return;
		const focused = document.activeElement;
		const inScene = focused instanceof HTMLElement && focused.closest('.scene-frame') !== null;
		// Pressing Open… disables it, which can already have dropped its focus.
		const opener = inScene ? focused : openRef.current;
		// The demonstration opens the panel by itself: focus stays with a reader who is elsewhere on the page.
		if (inScene || focused === document.body) sheetRef.current?.focus({ preventScroll: true });
		return () => {
			// Only when the focus went away with the panel, not when the reader has moved it.
			if (document.activeElement === document.body) opener?.focus({ preventScroll: true });
		};
	}, [sheet]);

	const show = () => {
		if (sheet) return;
		setSelected([]);
		setAnchor(undefined);
		setSheet(true);
		log('showOpenDialog({ filters: Markdown })');
	};
	useRun(runs, show);

	const choose = (name: string, event: MouseEvent) => {
		if (event.shiftKey && anchor) {
			const from = choosable.indexOf(anchor);
			const to = choosable.indexOf(name);
			setSelected(choosable.slice(Math.min(from, to), Math.max(from, to) + 1));
			return;
		}
		if (event.metaKey || event.ctrlKey) {
			setSelected((list) => (list.includes(name) ? list.filter((item) => item !== name) : [...list, name]));
		} else {
			setSelected([name]);
		}
		setAnchor(name);
	};
	const toggle = (name: string) => {
		setSelected((list) => (list.includes(name) ? list.filter((item) => item !== name) : [...list, name]));
		setAnchor(name);
	};

	const cancel = () => {
		setSheet(false);
		log('result.canceled → true');
	};
	const confirm = () => {
		if (selected.length === 0) return;
		const paths = choosable.filter((name) => selected.includes(name));
		setSheet(false);
		setOpened((list) => [...list, ...paths.filter((name) => !list.includes(name))]);
		setTab(paths[0]);
		log(`result.paths → ${listPaths(paths)}`);
	};
	const onSheetKey = (event: KeyboardEvent) => {
		if (event.key === 'Escape') cancel();
		if (event.key === 'Enter' && (event.target as Element).tagName !== 'BUTTON') {
			// Closing the panel moves focus to a button, which this same press would click.
			event.preventDefault();
			confirm();
		}
	};

	const main = windows.at(0);
	return (
		<div className="s-desk">
			{main ? (
				<Win
					front
					onFocus={() => focus(main.id)}
					onMove={(dx, dy) => move(main.id, dx, dy)}
					toolbar={
						<span className="s-dlg-toolbar">
							<span className="s-dlg-name">Skylog</span>
							<button className="s-btn" disabled={sheet} onClick={show} ref={openRef} type="button">
								Open…
							</button>
						</span>
					}
					window={main}
				>
					{opened.length === 0 ? (
						<p className="s-dlg-empty">No documents open. Choose Open… to pick Markdown files.</p>
					) : (
						<div className="s-dlg-docs">
							<div className="s-dlg-tabs" role="tablist">
								{opened.map((name) => (
									<button
										aria-selected={name === tab}
										className="s-dlg-tab"
										key={name}
										onClick={() => setTab(name)}
										role="tab"
										type="button"
									>
										{name}
									</button>
								))}
							</div>
							<div className="s-dlg-page">
								<b># {tab?.replace(/\.(md|markdown)$/, '')}</b>
								<span />
								<span />
								<span className="short" />
							</div>
						</div>
					)}
					{sheet ? (
						<div
							aria-label="Open"
							aria-modal="true"
							className="s-dlg-sheet"
							onKeyDown={onSheetKey}
							ref={sheetRef}
							role="dialog"
							tabIndex={-1}
						>
							<nav className="s-dlg-side">
								<small>Favourites</small>
								{['Recents', 'Documents', 'Downloads'].map((name) => (
									<button
										aria-pressed={place === name}
										className="s-dlg-place"
										key={name}
										onClick={() => setPlace(name)}
										type="button"
									>
										{name}
									</button>
								))}
							</nav>
							<div className="s-dlg-main">
								<div className="s-dlg-path">
									<b>{place}</b>
									<span className="s-dlg-filter">Markdown</span>
								</div>
								<ul className="s-dlg-list">
									{files.map((file) => {
										const ok = allowed(file.name);
										const on = selected.includes(file.name);
										return (
											<li className={cx(!ok && 'off', on && 'on')} key={file.name}>
												<input
													aria-label={`Select ${file.name}`}
													checked={on}
													disabled={!ok}
													onChange={() => toggle(file.name)}
													type="checkbox"
												/>
												<button
													className="s-dlg-row"
													disabled={!ok}
													onClick={(event) => choose(file.name, event)}
													onDoubleClick={confirm}
													type="button"
												>
													<FileIcon name={file.name} size={18} />
													<span>{file.name}</span>
													<small>{file.date}</small>
												</button>
											</li>
										);
									})}
								</ul>
								<div className="s-dlg-actions">
									<button className="s-btn" onClick={cancel} type="button">
										Cancel
									</button>
									<button className="s-btn primary" disabled={selected.length === 0} onClick={confirm} type="button">
										Open
									</button>
								</div>
							</div>
						</div>
					) : null}
				</Win>
			) : null}
		</div>
	);
}
