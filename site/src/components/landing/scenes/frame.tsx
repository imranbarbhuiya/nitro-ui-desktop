import { scenes } from '.';

import { useCallback, useEffect, useRef, useState } from 'react';

import { desk, ScaleProvider } from './kit';

interface Line {
	readonly id: number;
	readonly text: string;
}

/** The desk a scene plays on, with Run, Reset and the log of what the code's callbacks receive. */
export function SceneFrame({ href }: { readonly href: string }) {
	const entry = scenes[href];
	const frameRef = useRef<HTMLDivElement>(null);
	const nextId = useRef(0);
	const [scale, setScale] = useState(1);
	const [runs, setRuns] = useState(0);
	const [lines, setLines] = useState<readonly Line[]>([]);
	const [generation, setGeneration] = useState(0);
	const [mac, setMac] = useState(true);

	useEffect(() => {
		setMac(/Mac|iPhone|iPad/.test(navigator.platform));
	}, []);

	useEffect(() => {
		const frame = frameRef.current;
		if (!frame) return;
		const observer = new ResizeObserver(([item]) => {
			setScale(Math.min(1.2, item.contentRect.width / desk.width));
		});
		observer.observe(frame);
		return () => observer.disconnect();
	}, []);

	const log = useCallback((text: string) => {
		nextId.current += 1;
		const id = nextId.current;
		setLines((list) => [...list.slice(-2), { id, text }]);
	}, []);

	const reset = () => {
		setGeneration((value) => value + 1);
		setRuns(0);
		setLines([]);
	};

	if (!entry) return null;
	const { Scene, hint, run } = entry;
	return (
		<div className="scene-frame">
			<div className="scene-desk" ref={frameRef} style={{ height: desk.height * scale }}>
				<ScaleProvider value={scale}>
					<div className="scene" key={generation} style={{ zoom: scale }}>
						<Scene log={log} runs={runs} />
					</div>
				</ScaleProvider>
			</div>
			<div className="scene-bar">
				<button className="scene-run" onClick={() => setRuns((value) => value + 1)} type="button">
					{run}
				</button>
				<output aria-live="polite" className="scene-log">
					{lines.length === 0 ? (
						<span className="hint">
							{mac ? hint : hint.replaceAll('⌘⇧', 'Ctrl+Shift+').replaceAll('⌘-', 'Ctrl-').replaceAll('⌘', 'Ctrl+')}
						</span>
					) : (
						lines.map((line) => <span key={line.id}>{line.text}</span>)
					)}
				</output>
				<button className="scene-reset" onClick={reset} type="button">
					Reset
				</button>
			</div>
		</div>
	);
}
