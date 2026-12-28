import { useEffect, useState } from 'react';

import { MenuBar, useRun, useWindows, Win } from './kit';

import type { SceneProps } from './kit';

const session = 25 * 60_000;

interface Focus {
	readonly streak: number;
	/** When the running session ends, in milliseconds since the Unix epoch. */
	readonly endsAt: number | null;
}

/** One digit per day, 0 to 4, a week per column. The last one is today. */
const days = '0112010022131012231310132422013343220244332113443431244344240';

function clock(ms: number) {
	const seconds = Math.max(0, Math.ceil(ms / 1_000));
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function Days({ list, streaking }: { readonly list: string; readonly streaking: boolean }) {
	return (
		<span aria-hidden="true" className="s-widget-days">
			{Array.from(list, (level, index) => (
				// The days never move, so a day's place is its identity.
				<i data-level={streaking && index === list.length - 1 ? '3' : level} key={index} />
			))}
		</span>
	);
}

/** Two sizes of one widget on the desktop, and the app that sends it data. */
export default function WidgetsScene({ log, runs }: SceneProps) {
	const [focus, setFocus] = useState<Focus>({ streak: 12, endsAt: null });
	const [now, setNow] = useState(0);
	const {
		windows,
		focus: bringForward,
		move,
		close,
	} = useWindows([{ id: 'main', title: 'Focus', x: 352, y: 62, w: 250, h: 206 }]);

	const start = () => {
		const time = Date.now();
		setNow(time);
		setFocus({ streak: 13, endsAt: time + session });
		log("Widgets.setData('focus', { streak: 13, … })");
	};
	useRun(runs, () => {
		start();
		log("getPlacedWidgets() → 'small', 'medium'");
	});

	const running = focus.endsAt !== null;
	useEffect(() => {
		if (!running) return;
		const timer = setInterval(() => setNow(Date.now()), 1_000);
		return () => clearInterval(timer);
	}, [running]);

	const left = focus.endsAt === null ? undefined : clock(focus.endsAt - now);
	const status = (
		<span className={left ? 's-widget-status running' : 's-widget-status'}>
			<b>{left ?? 'Ready'}</b>
			<span>{left ? 'in focus' : 'no session'}</span>
		</span>
	);

	return (
		<div className="s-desk s-widget-desk">
			<MenuBar app="Focus">
				<span>File</span>
				<span>Edit</span>
				<span>Window</span>
			</MenuBar>
			<div aria-label="Medium widget" className="s-widget medium" role="group">
				<span className="s-widget-main">
					<span className="s-widget-streak">{focus.streak} days</span>
					{status}
				</span>
				<Days list={days.slice(-56)} streaking={running} />
			</div>
			<div aria-label="Small widget" className="s-widget small" role="group">
				<span className="s-widget-streak">{focus.streak} days</span>
				{status}
				<Days list={days.slice(-7)} streaking={running} />
			</div>
			{windows.map((window) => (
				<Win
					front
					key={window.id}
					onClose={() => close(window.id)}
					onFocus={() => bringForward(window.id)}
					onMove={(dx, dy) => move(window.id, dx, dy)}
					window={window}
				>
					<div className="s-widget-app">
						<b>{left ?? '25:00'}</b>
						<span>{focus.streak} day streak</span>
						<button onClick={start} type="button">
							{left ? 'Start again' : 'Start session'}
						</button>
					</div>
				</Win>
			))}
		</div>
	);
}
