import { createRouter } from '@tanstack/react-router';

import { NotFound } from '@/components/not-found';
import { RouteError } from '@/components/route-error';

import { routeTree } from './routeTree.gen';

import type { DocsEntryRef } from '@/lib/docs-entry';

export function getRouter() {
	const router = createRouter({
		routeTree,
		defaultPreload: 'intent',
		scrollRestoration: true,
		// Docs pages cross-fade with the sidebar held still; see styles/transitions.css. A link to a heading on the same
		// page only scrolls: a cross-fade there shows the page twice for a moment.
		defaultViewTransition: { types: ({ pathChanged }) => (pathChanged ? [] : false) },
		defaultNotFoundComponent: NotFound,
		// A loader or a page that throws. There is no pending component on purpose: it would replace the page on
		// screen with an empty one while the next loads. `RoutePending` in the root shows a bar over the old page.
		defaultErrorComponent: RouteError,
		// A docs page's body is its own chunk. Load it before hydrating: a body still loading when the page hydrates
		// is dropped by the first update React gets (a saved theme, say), which empties the page and loses the scroll
		// to a `#section` link.
		dehydrate: () => ({ docs: docsEntryRef() }),
		hydrate: async ({ docs }) => {
			if (!docs) return;
			const { entryFor } = await import('@/lib/docs-entry');
			await entryFor(docs)?.preload();
		},
	});

	function docsEntryRef(): DocsEntryRef | undefined {
		const page = router.state.matches.find((match) => match.routeId === '/docs/$')?.loaderData;
		return page && { collection: page.collection, entryPath: page.entryPath };
	}

	return router;
}
