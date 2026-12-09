import { useCallback, useEffect, useRef, useState } from 'react';

import { cx, useLater, useRun, useWindows, Win } from './kit';

import type { SceneProps } from './kit';

interface Row {
	readonly name: string;
	readonly detail: string;
}

type Source = 'inbox' | 'flagged' | 'archive' | 'tonight' | 'wishlist';

const orion = { name: 'Orion Nebula', detail: 'M42, best at 00:58' };
const pleiades = { name: 'Pleiades', detail: 'M45, best at 22:40' };
const jupiter = { name: 'Jupiter', detail: 'Rises 16:20, best at 23:10' };

const initialRows: Record<Source, readonly Row[]> = {
	inbox: [
		orion,
		{ name: 'Andromeda Galaxy', detail: 'M31, best at 20:15' },
		pleiades,
		jupiter,
		{ name: 'Betelgeuse', detail: 'In Orion, rises 19:05' },
		{ name: 'Crab Nebula', detail: 'M1, best at 02:10' },
	],
	flagged: [orion, jupiter],
	archive: [
		{ name: 'Ring Nebula', detail: 'M57, logged in August' },
		{ name: 'Moon', detail: 'Full, logged Nov 15' },
	],
	tonight: [orion, pleiades, jupiter],
	wishlist: [
		{ name: 'Horsehead Nebula', detail: 'Near Orion’s belt, needs a filter' },
		{ name: 'Whirlpool Galaxy', detail: 'M51, best in spring' },
	],
};

const sections: readonly { title: string; items: readonly { id: Source; label: string }[] }[] = [
	{
		title: 'Observations',
		items: [
			{ id: 'inbox', label: 'Inbox' },
			{ id: 'flagged', label: 'Flagged' },
			{ id: 'archive', label: 'Archive' },
		],
	},
	{
		title: 'Lists',
		items: [
			{ id: 'tonight', label: 'Tonight' },
			{ id: 'wishlist', label: 'Wishlist' },
		],
	},
];

const titles: Record<Source, string> = {
	inbox: 'Inbox',
	flagged: 'Flagged',
	archive: 'Archive',
	tonight: 'Tonight',
	wishlist: 'Wishlist',
};

function Icon({ id }: { readonly id: Source | 'sidebar' | 'compose' | 'search' }) {
	const paths: Record<typeof id, string> = {
		inbox: 'M2.5 9.5 4.5 3.5h7l2 6v3h-11zM2.5 9.5h3.5l.8 1.5h2.4l.8-1.5h3.5',
		flagged: 'M4 14V2.5M4 3h8l-1.8 3L12 9H4',
		archive: 'M2.5 3.5h11v3h-11zM3.5 6.5v6.5h9V6.5M6.5 9h3',
		tonight: 'M12.5 10A5.5 5.5 0 0 1 6 3.5a5.5 5.5 0 1 0 6.5 6.5z',
		wishlist: 'M8 2.5l1.7 3.6 3.8.5-2.8 2.6.7 3.8L8 11.2 4.6 13l.7-3.8-2.8-2.6 3.8-.5z',
		sidebar: 'M2 3.5h12v9H2zM6 3.5v9',
		compose: 'M3 13h10M4.5 10.5l7-7 1.5 1.5-7 7H4.5z',
		search: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.3 10.3 13.5 13.5',
	};
	return (
		<svg aria-hidden="true" className="s-tb-icon" fill="none" viewBox="0 0 16 16">
			<path d={paths[id]} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.3" />
		</svg>
	);
}

const clip = (text: string) => (text.length > 18 ? `${text.slice(0, 17)}…` : text);

/** An Inbox window with a unified toolbar and a source list; Run types into its search field. */
export default function ToolbarsScene({ log, runs }: SceneProps) {
	const later = useLater();
	const [rows, setRows] = useState(initialRows);
	const [source, setSource] = useState<Source>('inbox');
	const [selected, setSelected] = useState<string | null>(null);
	const [query, setQuery] = useState('');
	const [sidebar, setSidebar] = useState(true);
	const added = useRef(0);
	const typing = useRef(0);
	const { windows, focus, move, close } = useWindows([{ id: 'inbox', title: 'Inbox', x: 20, y: 16, w: 600, h: 306 }]);

	// The log shows what onSearchChange receives, at most every 350 ms, always ending on the latest text.
	const pending = useRef('');
	const sent = useRef('');
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const flush = useCallback(() => {
		const send = () => {
			timer.current = undefined;
			if (pending.current === sent.current) return;
			sent.current = pending.current;
			log(`onSearchChange('search', '${clip(pending.current)}')`);
			timer.current = setTimeout(send, 350);
		};
		send();
	}, [log]);
	useEffect(() => () => clearTimeout(timer.current), []);

	const search = (text: string) => {
		setQuery(text);
		pending.current = text;
		if (!timer.current) flush();
	};

	useRun(runs, () => {
		typing.current += 1;
		const session = typing.current;
		search('');
		const word = 'Orion';
		for (let index = 1; index <= word.length; index++) {
			later(() => {
				if (typing.current === session) search(word.slice(0, index));
			}, index * 130);
		}
	});

	const needle = query.trim().toLowerCase();
	const shown = rows[source].filter(
		(row) => !needle || row.name.toLowerCase().includes(needle) || row.detail.toLowerCase().includes(needle),
	);

	const toolbar = (
		<div className="s-tb-bar">
			<button
				aria-label={sidebar ? 'Hide sidebar' : 'Show sidebar'}
				aria-pressed={sidebar}
				className="s-tb-button"
				onClick={() => setSidebar((value) => !value)}
				type="button"
			>
				<Icon id="sidebar" />
			</button>
			<span className="s-tb-heading">
				<b>{titles[source]}</b>
				<span>
					{rows[source].length} {rows[source].length === 1 ? 'observation' : 'observations'}
				</span>
			</span>
			<button
				aria-label="New observation"
				className="s-tb-button"
				onClick={() => {
					added.current += 1;
					const row = { name: `New observation ${added.current}`, detail: 'Just now' };
					setRows((current) => ({ ...current, inbox: [row, ...current.inbox] }));
					setSource('inbox');
					setSelected(row.name);
				}}
				type="button"
			>
				<Icon id="compose" />
			</button>
			<label className="s-tb-search" data-nodrag>
				<Icon id="search" />
				<input
					aria-label="Search"
					onChange={(event) => {
						typing.current += 1;
						search(event.target.value);
					}}
					placeholder="Search"
					spellCheck={false}
					type="search"
					value={query}
				/>
			</label>
		</div>
	);

	return (
		<div className="s-desk s-tb">
			{windows.map((window) => (
				<Win
					className="s-tb-win"
					front
					key={window.id}
					onClose={() => close(window.id)}
					onFocus={() => focus(window.id)}
					onMove={(dx, dy) => move(window.id, dx, dy)}
					toolbar={toolbar}
					window={window}
				>
					<div className={cx('s-tb-body', !sidebar && 'collapsed')}>
						<nav aria-label="Sources" className="s-tb-side">
							{sections.map((section) => (
								<div key={section.title}>
									<p>{section.title}</p>
									{section.items.map((item) => (
										<button
											aria-current={item.id === source}
											key={item.id}
											onClick={() => {
												setSource(item.id);
												setSelected(null);
											}}
											tabIndex={sidebar ? undefined : -1}
											type="button"
										>
											<Icon id={item.id} />
											<span>{item.label}</span>
											{item.id === 'inbox' ? <span className="s-tb-count">{rows.inbox.length}</span> : null}
										</button>
									))}
								</div>
							))}
						</nav>
						<ul aria-label={titles[source]} className="s-tb-list">
							{shown.map((row) => (
								<li key={row.name}>
									<button aria-pressed={row.name === selected} onClick={() => setSelected(row.name)} type="button">
										<b>{row.name}</b>
										<span>{row.detail}</span>
									</button>
								</li>
							))}
							{shown.length === 0 ? (
								<li className="s-tb-none">
									No matches for “{query}” in {titles[source]}.
								</li>
							) : null}
						</ul>
					</div>
				</Win>
			))}
			{windows.length === 0 ? <p className="s-empty">No windows open. Press Reset.</p> : null}
		</div>
	);
}
