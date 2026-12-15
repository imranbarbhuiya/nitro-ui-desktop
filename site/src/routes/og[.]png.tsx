import { createFileRoute } from '@tanstack/react-router';

import { homeArt, platformChips } from '@/lib/og-art';
import { renderOgImage } from '@/lib/og.server';
import { site } from '@/lib/site';

export const Route = createFileRoute('/og.png')({
	server: {
		handlers: {
			GET: () =>
				renderOgImage({
					title: `${site.tagline.replace('Four platforms', 'Four\u00A0platforms')}.`,
					description: 'Bring your iOS and Android app to macOS and Windows with the same React components.',
					art: homeArt(),
					footer: platformChips(),
					titleSize: 62,
				}),
		},
	},
});
