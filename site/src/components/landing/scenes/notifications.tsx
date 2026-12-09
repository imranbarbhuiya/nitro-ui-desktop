import { useEffect, useRef, useState } from 'react';

import { MenuBar, Sky, useRun, useWindows, Win } from './kit';

import type { SceneProps } from './kit';

type Permission = 'notDetermined' | 'authorized' | 'denied';

interface Banner {
	readonly id: string;
}

const title = 'Export complete';

/** One banner: leaves on its own after a few seconds, or when clicked or closed. */
function NoteBanner({
	banner,
	onClick,
	onClose,
}: {
	readonly banner: Banner;
	readonly onClick: () => void;
	readonly onClose: () => void;
}) {
	const latest = useRef(onClose);
	useEffect(() => {
		latest.current = onClose;
	});
	useEffect(() => {
		const timer = setTimeout(() => latest.current(), 6_000);
		return () => clearTimeout(timer);
	}, [banner.id]);
	return (
		<div className="s-note-banner">
			<button className="s-note-body" onClick={onClick} type="button">
				<img alt="" className="s-note-icon" height={30} src="/favicon.svg" width={30} />
				<span className="s-note-text">
					<span className="s-note-head">
						<b>{title}</b>
						<span>now</span>
					</span>
					<span>Saved to Downloads.</span>
				</span>
			</button>
			<button aria-label="Close notification" className="s-note-close" onClick={onClose} type="button">
				×
			</button>
		</div>
	);
}

/** Run asks for permission the first time, then shows a banner each time, like the code beside it. */
export default function NotificationsScene({ log, runs }: SceneProps) {
	const [permission, setPermission] = useState<Permission>('notDetermined');
	const [asking, setAsking] = useState(false);
	const [banners, setBanners] = useState<readonly Banner[]>([]);
	const shown = useRef(0);
	const allowRef = useRef<HTMLButtonElement>(null);
	const { windows, focus, move, close } = useWindows([{ id: 'main', title: 'Skylog', x: 40, y: 52, w: 300, h: 200 }]);

	const show = () => {
		shown.current += 1;
		const id = `export-${shown.current}`;
		// The newest banner goes on top; macOS keeps a short stack.
		setBanners((list) => [{ id }, ...list].slice(0, 3));
		log(`show({ title: '${title}' }) → '${id}'`);
	};

	useRun(runs, () => {
		log(`getPermissionStatus() → '${permission}'`);
		if (permission === 'notDetermined') setAsking(true);
		else if (permission === 'authorized') show();
	});

	useEffect(() => {
		if (!asking) return;
		allowRef.current?.focus({ preventScroll: true });
		const onKey = (event: KeyboardEvent) => {
			if (event.key === 'Escape') setAsking(false);
		};
		addEventListener('keydown', onKey);
		return () => removeEventListener('keydown', onKey);
	}, [asking]);

	const answer = (allowed: boolean) => {
		const status: Permission = allowed ? 'authorized' : 'denied';
		setAsking(false);
		setPermission(status);
		log(`requestPermission() → '${status}'`);
		if (allowed) show();
	};

	const dismiss = (id: string) => setBanners((list) => list.filter((item) => item.id !== id));

	return (
		<div className="s-desk s-note">
			<MenuBar>
				<span>File</span>
				<span>Edit</span>
				<span>View</span>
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
					<div className="s-note-sky">
						<Sky />
					</div>
				</Win>
			))}
			<div aria-label="Notifications" className="s-note-stack" role="region">
				{banners.map((banner) => (
					<NoteBanner
						banner={banner}
						key={banner.id}
						onClick={() => {
							log(`onClick → { id: '${banner.id}' }`);
							dismiss(banner.id);
						}}
						onClose={() => dismiss(banner.id)}
					/>
				))}
			</div>
			{asking ? (
				<div className="s-note-scrim">
					<div aria-labelledby="s-note-ask" aria-modal="true" className="s-note-alert" role="alertdialog">
						<img alt="" height={46} src="/favicon.svg" width={46} />
						<b id="s-note-ask">“Skylog” would like to send you notifications</b>
						<p>Notifications may include alerts, sounds and icon badges. You can change this in System Settings.</p>
						<div className="s-note-actions">
							<button onClick={() => answer(false)} type="button">
								Don’t Allow
							</button>
							<button className="default" onClick={() => answer(true)} ref={allowRef} type="button">
								Allow
							</button>
						</div>
					</div>
				</div>
			) : null}
		</div>
	);
}
