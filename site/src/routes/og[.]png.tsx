import { createFileRoute } from '@tanstack/react-router';

import { homeArt, platformChips } from '@/lib/og-art';
import { renderOgImage } from '@/lib/og.server';
import { site } from '@/lib/site';

export const Route = createFileRoute('/og.png')({
	server: {
		handlers: {
			GET: () =>
				renderOgImage({
					title: `${site.tagline}.`,
					description:
						'Your components render as real platform views. The same src/ keeps building for iOS and Android.',
					art: homeArt(),
					footer: platformChips(),
					titleSize: 62,
				}),
		},
	},
});
