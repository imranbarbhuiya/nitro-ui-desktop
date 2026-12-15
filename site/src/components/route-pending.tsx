import { useRouterState } from '@tanstack/react-router';

/**
 * A thin bar along the top of the window while a navigation loads. The router keeps the old page on screen until the
 * new one has its data, so on a slow connection a click would otherwise look like it did nothing.
 *
 * The bar is always in the page and only its styles change, so the wait before it shows is a transition delay: a
 * navigation that finishes within 150 ms never shows it. It creeps towards the right edge without reaching it, then
 * fades out where it stands. With reduced motion it is a full-width bar that appears and disappears.
 */
export function RoutePending() {
	const loading = useRouterState({ select: (state) => state.isLoading });

	return (
		<div
			aria-hidden
			className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 origin-left scale-x-0 bg-fd-primary opacity-0 [transition:opacity_200ms,scale_0s_200ms] data-loading:scale-x-90 data-loading:opacity-100 data-loading:[transition:scale_10s_cubic-bezier(0.1,0.7,0.1,1)_150ms,opacity_0s_150ms] motion-reduce:scale-x-100 motion-reduce:[transition:none] motion-reduce:data-loading:scale-x-100 motion-reduce:data-loading:[transition:opacity_0s_150ms]"
			data-loading={loading ? '' : undefined}
		/>
	);
}
