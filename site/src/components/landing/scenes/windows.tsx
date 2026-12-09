import { useRef } from 'react';

import { Sky, useRun, useWindows, Win } from './kit';

import type { SceneProps } from './kit';

/** Skylog's main window; Run opens an Inspector window beside it, like `createDesktopWindow` does. */
export default function WindowsScene({ log, runs }: SceneProps) {
	const opened = useRef(0);
	const { windows, front, focus, move, open, close } = useWindows([
		{ id: 'main', title: 'Skylog', x: 48, y: 34, w: 330, h: 236 },
	]);

	useRun(runs, () => {
		opened.current += 1;
		const index = opened.current;
		// 420 × 300 points, drawn at the desk's scale; each new one cascades from the last.
		const offset = ((index - 1) % 4) * 22;
		open({ id: `inspector-${index}`, title: 'Inspector', x: 300 + offset, y: 70 + offset, w: 252, h: 180 });
		log("createDesktopWindow({ title: 'Inspector' })");
	});

	return (
		<div className="s-desk s-windows">
			{windows.map((window) => (
				<Win
					front={window.id === front}
					key={window.id}
					onClose={() => {
						close(window.id);
						if (window.id !== 'main') log("win.onClose → 'closed'");
					}}
					onFocus={() => focus(window.id)}
					onMove={(dx, dy) => move(window.id, dx, dy)}
					window={window}
				>
					{window.id === 'main' ? (
						<div className="s-skyview">
							<Sky />
							<span className="s-caption">Orion Nebula</span>
						</div>
					) : (
						<dl className="s-inspector">
							<div>
								<dt>Target</dt>
								<dd>Orion Nebula</dd>
							</div>
							<div>
								<dt>Magnitude</dt>
								<dd>4.0</dd>
							</div>
							<div>
								<dt>Best at</dt>
								<dd>00:58</dd>
							</div>
							<p>Its own React root, on the same JS runtime as Skylog.</p>
						</dl>
					)}
				</Win>
			))}
			{windows.length === 0 ? <p className="s-empty">No windows open. Open one, or press Reset.</p> : null}
		</div>
	);
}
