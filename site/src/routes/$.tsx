import { createFileRoute } from '@tanstack/react-router';

import { NotFound } from '@/components/not-found';

/**
 * Every path no other route matches. `/404` prerenders it to `404.html`, which the worker serves for unknown
 * paths; the browser then matches the same route, so the page hydrates as rendered.
 */
export const Route = createFileRoute('/$')({
	component: NotFound,
	head: () => ({ meta: [{ title: 'Page not found | NitroUI Desktop' }, { name: 'robots', content: 'noindex' }] }),
});
