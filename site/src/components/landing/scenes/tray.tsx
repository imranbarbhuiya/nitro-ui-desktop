import { useCallback, useState } from 'react';

import { cx, MenuBar, Sky, useLater, useRun, useWindows, Win } from './kit';
import { MenuPanel, useDismiss } from './menus';

import type { SceneProps } from './kit';

/** SF Symbols' arrow.triangle.2.circlepath, drawn as a template image. */
function SyncIcon({ spinning }: { readonly spinning: boolean }) {
	return (
		<svg aria-hidden="true" className={cx('s-tray-sync', spinning && 'spinning')} fill="none" viewBox="0 0 16 16">
			<g stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4">
				<path d="M13 7A5 5 0 0 0 4.2 4.6" />
				<path d="M3 9a5 5 0 0 0 8.8 2.4" />
				<path d="M13.6 3.6 13 7l-3.3-.8" />
				<path d="M2.4 12.4 3 9l3.3.8" />
			</g>
		</svg>
	);
}

function Wifi() {
	return (
		<svg aria-label="Wi-Fi" className="s-tray-status" fill="none" role="img" viewBox="0 0 18 14">
			<g stroke="currentColor" strokeLinecap="round" strokeWidth="1.6">
				<path d="M1.5 5a11 11 0 0 1 15 0" />
				<path d="M4.2 7.8a7 7 0 0 1 9.6 0" />
				<path d="M6.9 10.5a3 3 0 0 1 4.2 0" />
			</g>
			<circle cx="9" cy="12.6" fill="currentColor" r="1.1" />
		</svg>
	);
}

function Battery() {
	return (
		<svg aria-label="Battery 80%" className="s-tray-status battery" fill="none" role="img" viewBox="0 0 26 13">
			<rect height="11" rx="3" stroke="currentColor" strokeOpacity=".5" width="22" x=".5" y="1" />
			<rect fill="currentColor" height="7" rx="1.5" width="15" x="2.5" y="3" />
			<path d="M24.5 4.5v4" stroke="currentColor" strokeLinecap="round" strokeOpacity=".5" strokeWidth="1.5" />
		</svg>
	);
}

/** The system menu bar; Run adds Skylog's Sync item with its menu, like `new DesktopTray(...)` and `setMenu`. */
export default function TrayScene({ log, runs }: SceneProps) {
	const later = useLater();
	const [added, setAdded] = useState(false);
	const [fresh, setFresh] = useState(false);
	const [open, setOpen] = useState(false);
	const [focusFirst, setFocusFirst] = useState(false);
	const [syncing, setSyncing] = useState(false);
	const [last, setLast] = useState('5 min ago');
	const { windows, focus, move, close } = useWindows([{ id: 'main', title: 'Skylog', x: 70, y: 74, w: 330, h: 220 }]);

	const closeMenu = useCallback(() => setOpen(false), []);
	useDismiss(open, closeMenu);

	useRun(runs, () => {
		setAdded(true);
		setFresh(true);
		later(() => setFresh(false), 700);
		log("new DesktopTray({ title: 'Sync' })");
	});

	const sync = () => {
		log('onClick → sync()');
		setSyncing(true);
		later(() => {
			setSyncing(false);
			setLast('just now');
		}, 1_200);
	};

	const item = added ? (
		<span className="s-menus-anchor">
			<button
				aria-expanded={open}
				aria-haspopup="menu"
				className={cx('s-tray-item', open && 'open', fresh && 'fresh')}
				data-menu-title="Sync"
				onClick={(event) => {
					setFocusFirst(event.detail === 0);
					setOpen((value) => !value);
				}}
				onKeyDown={(event) => {
					if (event.key !== 'ArrowDown') return;
					event.preventDefault();
					setFocusFirst(true);
					setOpen(true);
				}}
				type="button"
			>
				<SyncIcon spinning={syncing} />
				Sync
			</button>
			{open ? (
				<MenuPanel
					autoFocus={focusFirst}
					className="s-tray-menu"
					items={[
						{ label: 'Sync Now', onSelect: sync },
						{},
						{ label: syncing ? 'Syncing…' : `Last synced ${last}`, disabled: true },
						{
							label: 'Quit Skylog',
							shortcut: '⌘Q',
							onSelect: () => {
								setAdded(false);
								close('main');
							},
						},
					]}
					label="Sync"
					onClose={(refocus) => {
						setOpen(false);
						if (refocus) document.querySelector<HTMLButtonElement>('.s-tray-item')?.focus();
					}}
				/>
			) : null}
		</span>
	) : null;

	return (
		<div className="s-desk s-tray">
			<MenuBar
				extras={
					<>
						{item}
						<Wifi />
						<Battery />
					</>
				}
			>
				<span className="s-tray-title">File</span>
				<span className="s-tray-title">Edit</span>
				<span className="s-tray-title">View</span>
				<span className="s-tray-title">Window</span>
			</MenuBar>
			{windows.map((window) => (
				<Win
					front
					key={window.id}
					onClose={() => close(window.id)}
					onFocus={() => focus(window.id)}
					onMove={(dx, dy) => move(window.id, dx, dy)}
					window={window}
				>
					<div className="s-menus-body">
						<Sky />
						<span className="s-caption">{syncing ? 'Syncing…' : 'Orion Nebula'}</span>
					</div>
				</Win>
			))}
			{windows.length === 0 && !added ? <p className="s-empty">Skylog quit. Press Reset.</p> : null}
		</div>
	);
}
