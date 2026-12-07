import { createFileRoute } from '@tanstack/react-router';

import { renderOgImage } from '@/lib/og.server';
import { site } from '@/lib/site';

export const Route = createFileRoute('/og.png')({
	server: {
		handlers: {
			GET: () =>
				renderOgImage({
					title: `${site.tagline}.`,
					description: 'AppKit on macOS today, Windows planned. Your iOS and Android builds stay unchanged.',
				}),
		},
	},
});
