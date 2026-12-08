import { createRouter } from '@tanstack/react-router';

import { NotFound } from '@/components/not-found';

import { routeTree } from './routeTree.gen';

export function getRouter() {
	return createRouter({
		routeTree,
		defaultPreload: 'intent',
		scrollRestoration: true,
		// Docs pages cross-fade with the sidebar held still; see styles/transitions.css.
		defaultViewTransition: true,
		defaultNotFoundComponent: NotFound,
	});
}
