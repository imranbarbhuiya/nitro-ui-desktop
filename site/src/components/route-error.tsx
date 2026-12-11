import { useRouter } from '@tanstack/react-router';
import { useEffect, useMemo } from 'react';

import type { ErrorComponentProps } from '@tanstack/react-router';

const reloadedAtKey = 'nd-reloaded-for-missing-file';

/** A script or stylesheet the page asked for isn't there. Each browser words it differently; the last is Vite's. */
function isMissingFile(error: unknown) {
	const message = error instanceof Error ? error.message : '';
	return [
		'Failed to fetch dynamically imported module',
		'error loading dynamically imported module',
		'Importing a module script failed',
		'Unable to preload CSS',
	].some((start) => message.startsWith(start));
}

/** Whether this tab reloaded for a missing file within the last minute, so a reload that didn't help isn't repeated. */
function reloadedRecently() {
	try {
		return Date.now() - Number(sessionStorage.getItem(reloadedAtKey)) < 60_000;
	} catch {
		// No storage (blocked, or rendering on the server): without a record of the reload it could loop.
		return true;
	}
}

/**
 * Shown in place of a page that failed to load or to render.
 *
 * A tab opened before a deploy still asks for the old build's files, which are gone. Reloading gets the new build, so
 * that case reloads by itself, once; if the file is still missing after that, the reader gets the message.
 */
export function RouteError({ error, reset }: ErrorComponentProps) {
	const router = useRouter();
	// Decided once per error: the effect below records the reload, which would turn this false while the page reloads.
	const reloading = useMemo(() => isMissingFile(error) && !reloadedRecently(), [error]);

	useEffect(() => {
		if (!reloading) return;
		sessionStorage.setItem(reloadedAtKey, String(Date.now()));
		window.location.reload();
	}, [reloading]);

	if (reloading) return null;

	return (
		<main
			className="mx-auto flex w-full max-w-md flex-1 flex-col items-start justify-center gap-4 px-6 py-24"
			role="alert"
		>
			<h1 className="font-display text-2xl font-semibold text-fd-foreground">This page didn't load</h1>
			<p className="text-fd-muted-foreground">
				The connection may have dropped, or the site was updated while this tab was open. Try again, or reload to get
				the current version.
			</p>
			<div className="flex flex-wrap gap-3">
				<button
					className="rounded-md bg-fd-primary px-4 py-2 text-sm font-medium text-fd-primary-foreground hover:opacity-90"
					onClick={async () => {
						// Runs the loaders again; the bar at the top shows while they do.
						await router.invalidate();
						reset();
					}}
					type="button"
				>
					Try again
				</button>
				<button
					className="rounded-md border border-fd-border px-4 py-2 text-sm font-medium text-fd-foreground hover:bg-fd-accent"
					onClick={() => window.location.reload()}
					type="button"
				>
					Reload the page
				</button>
			</div>
		</main>
	);
}
