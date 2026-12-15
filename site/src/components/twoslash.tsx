import { PopupContent as TwoslashContent, PopupTrigger as TwoslashTrigger } from 'fumadocs-twoslash/ui';
import { useEffect, useRef, useState } from 'react';

import type { ComponentProps, KeyboardEvent } from 'react';

const triggers = '.twoslash-hover';

/** Moves between the symbols of one code sample with the arrow keys. */
function moveBetweenSymbols(event: KeyboardEvent<HTMLButtonElement>) {
	const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
	const back = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
	if (!forward && !back && event.key !== 'Home' && event.key !== 'End') return;
	const all = [...(event.currentTarget.closest('pre')?.querySelectorAll<HTMLElement>(triggers) ?? [])];
	const at = all.indexOf(event.currentTarget);
	const next = event.key === 'Home' ? all[0] : event.key === 'End' ? all.at(-1) : all[at + (forward ? 1 : -1)];
	if (!next) return;
	event.preventDefault();
	next.focus();
}

/**
 * A symbol with a type hover. Fumadocs puts every one in the tab order, over a hundred stops on a long guide. Here
 * the first symbol of each sample is the stop: from it the arrow keys reach the others, and Enter opens the type.
 */
export function PopupTrigger(props: ComponentProps<typeof TwoslashTrigger>) {
	const ref = useRef<HTMLButtonElement>(null);
	const [first, setFirst] = useState(false);
	useEffect(() => {
		setFirst(ref.current?.closest('pre')?.querySelector(triggers) === ref.current);
	}, []);
	return <TwoslashTrigger {...props} onKeyDown={moveBetweenSymbols} ref={ref} tabIndex={first ? 0 : -1} />;
}

/** The type popup, starting at its symbol rather than centred on it, so it stays over the article. */
export function PopupContent(props: ComponentProps<typeof TwoslashContent>) {
	return <TwoslashContent align="start" {...props} />;
}
