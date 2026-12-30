import { useEffect, useRef, useState } from 'react';

import { cx, FileIcon, MenuBar, reducedMotion, useLater, useRun, useScale, useWindows, Win } from './kit';

import type { SceneProps } from './kit';

interface Ghost {
	readonly name: string;
	readonly x: number;
	readonly y: number;
	readonly dx: number;
	readonly dy: number;
	readonly go: boolean;
}

const documents = ['session-12.md', 'old-draft.md', 'orion.md', 'notes.txt'];

function Globe() {
	return (
		<svg aria-hidden="true" className="s-shell-glyph" height="20" viewBox="0 0 20 20" width="20">
			<circle cx="10" cy="10" fill="#3d8bf2" r="8.5" />
			<path
				d="M1.5 10h17M10 1.5c2.6 2.4 3.6 5.3 3.6 8.5S12.6 16.1 10 18.5M10 1.5C7.4 3.9 6.4 6.8 6.4 10s1 6.1 3.6 8.5"
				fill="none"
				stroke="#fff"
				strokeOpacity=".85"
				strokeWidth="1.1"
			/>
		</svg>
	);
}

function TrashCan({ full }: { readonly full: boolean }) {
	return (
		<svg aria-hidden="true" height="30" viewBox="0 0 30 30" width="30">
			{full ? (
				<g>
					<rect fill="#f4f4f6" height="9" rx="1" transform="rotate(-12 11 6)" width="8" x="7" y="2" />
					<rect fill="#dfe6f5" height="9" rx="1" transform="rotate(10 18 6)" width="8" x="14" y="2" />
				</g>
			) : null}
			<path d="M6 8h18l-1.6 18.2a2 2 0 0 1-2 1.8H9.6a2 2 0 0 1-2-1.8z" fill="rgba(235,238,245,.82)" />
			<path
				d="M11 12l.6 12M15 12v12M19 12l-.6 12"
				stroke="rgba(60,64,80,.35)"
				strokeLinecap="round"
				strokeWidth="1.2"
			/>
			<rect fill="rgba(235,238,245,.95)" height="2.4" rx="1.2" width="22" x="4" y="6.5" />
		</svg>
	);
}

/** Skylog asking the system to open a URL, reveal a file in Finder and move one to the Trash, like `DesktopShell`. */
export default function ShellScene({ log, runs }: SceneProps) {
	const scale = useScale();
	const later = useLater();
	const deskRef = useRef<HTMLDivElement>(null);
	const trashRef = useRef<HTMLSpanElement>(null);
	const rowRefs = useRef(new Map<string, HTMLLIElement>());
	const { windows, front, focus, move, open, close } = useWindows([
		{ id: 'main', title: 'Skylog', x: 16, y: 40, w: 304, h: 160 },
	]);
	const [files, setFiles] = useState<readonly string[]>(['session-12.md', 'old-draft.md']);
	const [revealed, setRevealed] = useState<string>();
	const [ghost, setGhost] = useState<Ghost>();
	const [trashed, setTrashed] = useState<readonly string[]>([]);
	const [bounce, setBounce] = useState(0);
	// Read by Run's delayed step, which would otherwise see the files from when Run was pressed.
	const latestFiles = useRef(files);
	useEffect(() => {
		latestFiles.current = files;
	}, [files]);

	const openUrl = () => {
		log("await openUrl('https://example.com')");
		open({ id: 'browser', title: 'example.com', x: 332, y: 32, w: 292, h: 150 });
	};
	const reveal = (name: string) => {
		log(`revealInFileManager('…/${name}')`);
		setRevealed(name);
		open({ id: 'finder', title: 'Documents', x: 332, y: 192, w: 292, h: 96 });
	};
	const moveToTrash = (name: string) => {
		const desk = deskRef.current?.getBoundingClientRect();
		const row = rowRefs.current.get(name)?.getBoundingClientRect();
		const trash = trashRef.current?.getBoundingClientRect();
		log(`await moveToTrash('…/${name}')`);
		setFiles((list) => list.filter((item) => item !== name));
		if (revealed === name) setRevealed(undefined);
		const land = () => {
			setGhost(undefined);
			setTrashed((list) => [...list, name]);
			setBounce((value) => value + 1);
		};
		if (!desk || !row || !trash || reducedMotion()) {
			land();
			return;
		}
		const x = (row.left - desk.left) / scale;
		const y = (row.top - desk.top) / scale;
		const dx = (trash.left + trash.width / 2 - row.left) / scale - 16;
		const dy = (trash.top + trash.height / 2 - row.top) / scale - 12;
		setGhost({ name, x, y, dx, dy, go: false });
		requestAnimationFrame(() => setGhost({ name, x, y, dx, dy, go: true }));
		later(land, 560);
	};

	useRun(runs, () => {
		openUrl();
		later(() => reveal('session-12.md'), 700);
		later(() => {
			if (latestFiles.current.includes('old-draft.md')) moveToTrash('old-draft.md');
			else log('old-draft.md is already in the Trash');
		}, 1_400);
	});

	return (
		<div className="s-desk" ref={deskRef}>
			<MenuBar>
				<span>File</span>
				<span>Edit</span>
				<span>Window</span>
			</MenuBar>
			{windows.map((window) => (
				<Win
					front={window.id === front}
					key={window.id}
					onClose={window.id === 'main' ? undefined : () => close(window.id)}
					onFocus={() => focus(window.id)}
					onMove={(dx, dy) => move(window.id, dx, dy)}
					window={window}
				>
					{window.id === 'main' ? (
						<ul className="s-shell-rows">
							<li>
								<Globe />
								<span className="s-shell-link">example.com</span>
								<button className="s-btn" onClick={openUrl} type="button">
									Open
								</button>
							</li>
							{files.map((name) => (
								<li
									key={name}
									ref={(node) => {
										if (node) rowRefs.current.set(name, node);
										else rowRefs.current.delete(name);
									}}
								>
									<FileIcon name={name} size={20} />
									<span>{name}</span>
									<button className="s-btn" onClick={() => reveal(name)} type="button">
										Show in Finder
									</button>
									<button
										aria-label={`Move ${name} to the Trash`}
										className="s-btn"
										onClick={() => moveToTrash(name)}
										type="button"
									>
										Trash
									</button>
								</li>
							))}
							{files.length === 0 ? <li className="s-shell-none">No files left. Press Reset.</li> : null}
						</ul>
					) : null}
					{window.id === 'browser' ? (
						<div className="s-shell-browser">
							<div className="s-shell-address">
								<span>example.com</span>
							</div>
							<div className="s-shell-page">
								<b>Example Domain</b>
								<p>This domain is for use in documentation examples without needing permission.</p>
								<span>Learn more</span>
							</div>
						</div>
					) : null}
					{window.id === 'finder' ? (
						<ul className="s-shell-finder">
							{documents
								.filter((name) => !trashed.includes(name))
								.map((name) => (
									<li className={cx(name === revealed && 'on')} key={`${name}-${revealed}`}>
										<FileIcon name={name} size={32} />
										<span>{name}</span>
									</li>
								))}
						</ul>
					) : null}
				</Win>
			))}
			<div aria-label="Dock" className="s-shell-dock" role="group">
				<span className="s-shell-app finder" title="Finder" />
				<span className="s-shell-app skylog" title="Skylog" />
				<span className="s-shell-sep" />
				<span
					className={cx('s-shell-trash', bounce > 0 && 'bump')}
					key={bounce}
					ref={trashRef}
					title={trashed.length > 0 ? `Trash, ${trashed.length} ${trashed.length === 1 ? 'item' : 'items'}` : 'Trash'}
				>
					<TrashCan full={trashed.length > 0} />
				</span>
			</div>
			{ghost ? (
				<span
					aria-hidden="true"
					className="s-shell-ghost"
					style={{
						left: ghost.x,
						top: ghost.y,
						transform: ghost.go ? `translate(${ghost.dx}px, ${ghost.dy}px) scale(0.35)` : undefined,
						opacity: ghost.go ? 0.4 : 1,
					}}
				>
					<FileIcon name={ghost.name} size={20} />
					<span>{ghost.name}</span>
				</span>
			) : null}
		</div>
	);
}
