import { useEffect, useRef, useState } from 'react';

import { cx, MenuBar, useRun, useWindows, Win } from './kit';

import type { SceneProps } from './kit';

const accelerator = 'CmdOrCtrl+Shift+K';

const isMacPlatform = () => {
	const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
	return /mac/i.test(nav.userAgentData?.platform ?? nav.platform);
};

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Notes is in front; Run registers a global shortcut, and pressing it opens Skylog's quick entry over Notes. */
export default function ShortcutsScene({ log, runs }: SceneProps) {
	const [mac, setMac] = useState(true);
	const [id, setId] = useState<string>();
	const [pressed, setPressed] = useState(false);
	const [entry, setEntry] = useState(false);
	const [text, setText] = useState('');
	// Read by the key listener, so a press right after Run already counts.
	const idRef = useRef<string>(undefined);
	const rootRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const pressTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const { windows, focus, move } = useWindows([{ id: 'notes', title: 'Notes', x: 70, y: 38, w: 420, h: 212 }]);

	useEffect(() => setMac(isMacPlatform()), []);

	useRun(runs, () => {
		if (id) {
			log(`Error: Global shortcut '${accelerator}' is already registered.`);
			return;
		}
		// Like the native API, which returns a UUID string.
		const next = crypto.randomUUID().toUpperCase();
		idRef.current = next;
		setId(next);
		log(`register('${accelerator}') → '${next}'`);
	});

	const trigger = () => {
		clearTimeout(pressTimer.current);
		setPressed(true);
		pressTimer.current = setTimeout(() => setPressed(false), 220);
		if (!idRef.current) return;
		log('onTrigger → showQuickEntry()');
		setText('');
		setEntry(true);
	};

	const latestTrigger = useRef(trigger);
	const latestLog = useRef(log);
	useEffect(() => {
		latestTrigger.current = trigger;
		latestLog.current = log;
	});

	useEffect(() => {
		// Capture runs before the site's own ⌘K search, which skips keys that are already handled. The keys stay
		// with the scene while it's shown, registered or not, so pressing them never opens the site's search instead.
		const onKey = (event: KeyboardEvent) => {
			if (event.code !== 'KeyK' || !event.shiftKey || !(mac ? event.metaKey : event.ctrlKey) || event.altKey) return;
			// The scene stays mounted, hidden, while another entry is shown.
			if (rootRef.current?.getClientRects().length === 0) return;
			event.preventDefault();
			event.stopPropagation();
			if (idRef.current) latestTrigger.current();
			else latestLog.current('Nothing is registered for these keys');
		};
		addEventListener('keydown', onKey, true);
		return () => removeEventListener('keydown', onKey, true);
	}, [mac]);

	useEffect(() => {
		if (!entry) return;
		inputRef.current?.focus({ preventScroll: true });
		const onKey = (event: KeyboardEvent) => {
			if (event.key === 'Escape') setEntry(false);
		};
		addEventListener('keydown', onKey);
		return () => removeEventListener('keydown', onKey);
	}, [entry]);

	useEffect(() => () => clearTimeout(pressTimer.current), []);

	const unregister = () => {
		if (!id) return;
		log(`unregister('${id}')`);
		idRef.current = undefined;
		setId(undefined);
		setEntry(false);
	};

	const keys = mac ? ['⌘', '⇧', 'K'] : ['Ctrl', '⇧', 'K'];
	const label = mac ? 'Command Shift K' : 'Control Shift K';

	return (
		<div className="s-desk s-keys" ref={rootRef}>
			<MenuBar app="Notes">
				<span>File</span>
				<span>Edit</span>
				<span>Format</span>
				<span>View</span>
			</MenuBar>
			{windows.map((window) => (
				<Win
					front={!entry}
					key={window.id}
					onFocus={() => focus(window.id)}
					onMove={(dx, dy) => move(window.id, dx, dy)}
					window={window}
				>
					<div className="s-keys-notes">
						<ul>
							<li className="on">Observing log</li>
							<li>Gear list</li>
							<li>Targets</li>
						</ul>
						<div>
							<b>Observing log</b>
							<p>Clear after 22:00. Seeing 3 of 5.</p>
							<p>Orion Nebula: trapezium split at 120×.</p>
							<p>Jupiter: two belts, Io in transit.</p>
						</div>
					</div>
				</Win>
			))}
			{entry ? (
				<form
					className="s-keys-entry"
					onSubmit={(event) => {
						event.preventDefault();
						const value = text.trim();
						if (value) log(`addObservation('${clip(value, 26)}')`);
						setEntry(false);
					}}
				>
					<img alt="" height={22} src="/favicon.svg" width={22} />
					<input
						aria-label="Add an observation"
						onChange={(event) => setText(event.target.value)}
						placeholder="Add an observation…"
						ref={inputRef}
						value={text}
					/>
					<kbd>↩</kbd>
				</form>
			) : null}
			<div className={cx('s-keys-strip', !id && 'off')}>
				<button
					aria-label={id ? `Press ${label}` : `${label} is not registered`}
					className={cx('s-keys-caps', pressed && 'down')}
					onClick={trigger}
					type="button"
				>
					{keys.map((key) => (
						<kbd className={key.length > 1 ? 'wide' : undefined} key={key}>
							{key}
						</kbd>
					))}
				</button>
				<span className="s-keys-state">{id ? `Registered as '${clip(id, 13)}'` : 'Not registered'}</span>
				{id ? (
					<button className="s-keys-off" onClick={unregister} type="button">
						Unregister
					</button>
				) : null}
			</div>
		</div>
	);
}
