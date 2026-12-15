import { scenes } from '.';

import { useCallback, useEffect, useRef, useState } from 'react';

import { desk, reducedMotion, ScaleProvider } from './kit';

interface Line {
	readonly id: number;
	readonly text: string;
}

/** Where the demonstration pointer is, in the frame's own pixels. */
interface Pointer {
	readonly x: number;
	readonly y: number;
	readonly pressing: boolean;
}

interface SceneFrameProps {
	readonly href: string;
	/** Only the shown entry's frame is visible; the others keep their state for when the reader comes back. */
	readonly active: boolean;
	/** Whether the frame may press Run by itself, the first time it is shown: only once the reader can see it. */
	readonly autoPlay: boolean;
	/** Called with each line the scene logs, so the page can point at the code that produced it. */
	readonly onLog: (text: string) => void;
}

/** The desk a scene plays on, with Run, Reset and the log of what the code's callbacks receive. */
export function SceneFrame({ href, active, autoPlay, onLog }: SceneFrameProps) {
	const entry = scenes[href];
	const frameRef = useRef<HTMLDivElement>(null);
	const deskRef = useRef<HTMLDivElement>(null);
	const runRef = useRef<HTMLButtonElement>(null);
	const nextId = useRef(0);
	const played = useRef(false);
	const [scale, setScale] = useState(1);
	const [runs, setRuns] = useState(0);
	const [lines, setLines] = useState<readonly Line[]>([]);
	const [generation, setGeneration] = useState(0);
	const [mac, setMac] = useState(true);
	const [touch, setTouch] = useState(false);
	const [pointer, setPointer] = useState<Pointer>();

	useEffect(() => {
		setMac(/Mac|iPhone|iPad/.test(navigator.platform));
		setTouch(matchMedia('(hover: none)').matches);
	}, []);

	useEffect(() => {
		const frame = deskRef.current;
		if (!frame) return;
		const observer = new ResizeObserver(([item]) => {
			// A hidden frame measures zero: keep its last scale for when it is shown again.
			if (item.contentRect.width > 0) setScale(Math.min(1.25, item.contentRect.width / desk.width));
		});
		observer.observe(frame);
		return () => observer.disconnect();
	}, []);

	const log = useCallback(
		(text: string) => {
			nextId.current += 1;
			const id = nextId.current;
			setLines((list) => [...list.slice(-2), { id, text }]);
			onLog(text);
		},
		[onLog],
	);

	// The first time the reader sees a scene, a pointer travels to Run and presses it, so the desk shows what the
	// code does before anyone has to work out that it can be run.
	useEffect(() => {
		if (!active || !autoPlay || played.current || reducedMotion()) return;
		const frame = frameRef.current;
		const run = runRef.current;
		if (!frame || !run) return;
		played.current = true;
		const timers: ReturnType<typeof setTimeout>[] = [];
		const later = (ms: number, step: () => void) => timers.push(setTimeout(step, ms));
		const box = frame.getBoundingClientRect();
		const target = run.getBoundingClientRect();
		const to = { x: target.left - box.left + target.width / 2, y: target.top - box.top + target.height / 2 };
		later(450, () => setPointer({ x: box.width * 0.62, y: box.height * 0.38, pressing: false }));
		later(520, () => setPointer({ ...to, pressing: false }));
		later(1_350, () => setPointer({ ...to, pressing: true }));
		later(1_480, () => setRuns((value) => value + 1));
		later(1_650, () => setPointer({ ...to, pressing: false }));
		later(2_300, () => setPointer(undefined));
		// The reader reaching for the scene first cancels the demonstration.
		const stop = () => {
			for (const timer of timers) clearTimeout(timer);
			setPointer(undefined);
		};
		frame.addEventListener('pointerdown', stop, { once: true });
		frame.addEventListener('keydown', stop, { once: true });
		return () => {
			for (const timer of timers) clearTimeout(timer);
			frame.removeEventListener('pointerdown', stop);
			frame.removeEventListener('keydown', stop);
		};
	}, [active, autoPlay]);

	const reset = () => {
		setGeneration((value) => value + 1);
		setRuns(0);
		setLines([]);
	};

	if (!entry) return null;
	const { Scene, hint, run } = entry;
	const shownHint = touch
		? `Tap “${run}” to play the code.`
		: mac
			? hint
			: hint.replaceAll('⌘⇧', 'Ctrl+Shift+').replaceAll('⌘-', 'Ctrl-').replaceAll('⌘', 'Ctrl+');
	return (
		<div className="scene-frame" hidden={!active} ref={frameRef}>
			<div className="scene-desk" ref={deskRef} style={{ height: desk.height * scale }}>
				<ScaleProvider value={scale}>
					<div className="scene" key={generation} style={{ zoom: scale }}>
						<Scene log={log} runs={runs} />
					</div>
				</ScaleProvider>
			</div>
			<div className="scene-bar">
				<button
					className={pointer?.pressing ? 'scene-run pressed' : 'scene-run'}
					onClick={() => setRuns((value) => value + 1)}
					ref={runRef}
					type="button"
				>
					{run}
				</button>
				<output aria-live="polite" className="scene-log">
					{lines.length === 0 ? (
						<span className="hint">{shownHint}</span>
					) : (
						lines.map((line) => <span key={line.id}>{line.text}</span>)
					)}
				</output>
				<button className="scene-reset" onClick={reset} type="button">
					Reset
				</button>
			</div>
			{pointer ? (
				<svg
					aria-hidden="true"
					className={pointer.pressing ? 'scene-pointer pressing' : 'scene-pointer'}
					style={{ translate: `${pointer.x}px ${pointer.y}px` }}
					viewBox="0 0 24 24"
				>
					<path d="M5 3v16.2l4.4-4.1 2.9 6.6 2.7-1.2-2.9-6.5H18z" />
				</svg>
			) : null}
		</div>
	);
}

/** The desk's place before any scene has loaded: the same box, so nothing moves when one does. */
export function ScenePlaceholder() {
	return (
		<div className="scene-frame">
			<div className="scene-desk scene-desk-empty" />
			<div className="scene-bar" />
		</div>
	);
}
