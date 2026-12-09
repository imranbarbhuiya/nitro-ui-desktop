import { useState } from 'react';

import { FileIcon, listPaths, useLater, useRun, useWindows, Win } from './kit';

import type { SceneProps } from './kit';
import type { KeyboardEvent, MouseEvent } from 'react';

interface Item {
	readonly type: string;
	readonly value: string;
}

const files = ['orion.md', 'm42.png', 'notes.txt'];

/** A note, a Finder window and a pasteboard viewer: copy HTML or files and see each type that lands on it. */
export default function ClipboardScene({ log, runs }: SceneProps) {
	const { windows, front, focus, move } = useWindows([
		{ id: 'finder', title: 'Documents', x: 22, y: 178, w: 300, h: 146 },
		{ id: 'viewer', title: 'Clipboard', x: 346, y: 24, w: 272, h: 230 },
		{ id: 'note', title: 'Note', x: 22, y: 18, w: 250, h: 146 },
	]);
	const [items, setItems] = useState<readonly Item[]>([]);
	const [changed, setChanged] = useState(0);
	const [selected, setSelected] = useState<readonly string[]>([]);
	const [pasted, setPasted] = useState<readonly string[]>([]);
	const later = useLater();

	const put = (next: readonly Item[]) => {
		setItems(next);
		setChanged((value) => value + 1);
	};
	const copyHtml = () => {
		put([
			{ type: 'public.html', value: '<b>hello</b>' },
			{ type: 'public.utf8-plain-text', value: 'hello' },
		]);
		log("setHtml('<b>hello</b>', 'hello')");
	};
	const copyFiles = () => {
		if (selected.length === 0) return;
		put(selected.map((name) => ({ type: 'public.file-url', value: `file:///…/${name}` })));
		log(`Finder copied ${listPaths(selected)}`);
	};
	const fileNames = (list: readonly Item[]) =>
		list.filter((item) => item.type === 'public.file-url').map((item) => item.value.split('/').at(-1) ?? '');
	const readFiles = (list: readonly Item[] = items) => log(`getFiles() → ${listPaths(fileNames(list))}`);
	const paste = () => {
		const text = items.find((item) => item.type === 'public.utf8-plain-text')?.value;
		log(`getText() → ${text === undefined ? 'undefined' : `'${text}'`}`);
		if (text !== undefined) setPasted((list) => [...list.slice(-1), text]);
	};

	useRun(runs, () => {
		copyHtml();
		// setHtml replaces what was there, so the files read back right after are none.
		later(() => readFiles([]), 450);
	});

	const pick = (name: string, event: MouseEvent) => {
		if (event.metaKey || event.ctrlKey || event.shiftKey) {
			setSelected((list) => (list.includes(name) ? list.filter((item) => item !== name) : [...list, name]));
		} else {
			setSelected([name]);
		}
	};
	const onKeyDown = (event: KeyboardEvent) => {
		if (!(event.metaKey || event.ctrlKey)) return;
		const key = event.key.toLowerCase();
		const inFinder = (event.target as Element).closest('[aria-label="Documents"]');
		if (key === 'c') {
			event.preventDefault();
			if (inFinder) copyFiles();
			else copyHtml();
		} else if (key === 'v') {
			event.preventDefault();
			paste();
		}
	};

	return (
		<div className="s-desk" onKeyDown={onKeyDown}>
			{windows.map((window) => (
				<Win
					front={window.id === front}
					key={window.id}
					onFocus={() => focus(window.id)}
					onMove={(dx, dy) => move(window.id, dx, dy)}
					window={window}
				>
					{window.id === 'note' ? (
						<div className="s-clip-note">
							<p>
								<b>hello</b>, from Skylog
							</p>
							{pasted.map((text, index) => (
								<p className="s-clip-pasted" key={`${index}-${text}`}>
									{text}
								</p>
							))}
							<div className="s-clip-actions">
								<button className="s-btn" onClick={copyHtml} type="button">
									Copy
								</button>
								<button className="s-btn" disabled={items.length === 0} onClick={paste} type="button">
									Paste
								</button>
							</div>
						</div>
					) : null}
					{window.id === 'finder' ? (
						<div className="s-clip-finder">
							<ul aria-label="Files" className="s-clip-files">
								{files.map((name) => (
									<li key={name}>
										<button
											aria-pressed={selected.includes(name)}
											className="s-clip-file"
											onClick={(event) => pick(name, event)}
											type="button"
										>
											<FileIcon name={name} size={30} />
											<span>{name}</span>
										</button>
									</li>
								))}
							</ul>
							<div className="s-clip-actions">
								<small>{selected.length === 0 ? 'Select files to copy' : `${selected.length} selected`}</small>
								<button className="s-btn" disabled={selected.length === 0} onClick={copyFiles} type="button">
									Copy
								</button>
							</div>
						</div>
					) : null}
					{window.id === 'viewer' ? (
						<div className="s-clip-viewer">
							{items.length === 0 ? (
								<p className="s-clip-none">The clipboard is empty.</p>
							) : (
								<dl className="s-clip-types" key={changed}>
									{items.map((item, index) => (
										<div key={`${item.type}-${index}`}>
											<dt>{item.type}</dt>
											<dd>{item.value}</dd>
										</div>
									))}
								</dl>
							)}
							<div className="s-clip-actions">
								<button className="s-btn" onClick={() => readFiles()} type="button">
									getFiles()
								</button>
							</div>
						</div>
					) : null}
				</Win>
			))}
		</div>
	);
}
