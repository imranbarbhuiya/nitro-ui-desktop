import { createFileRoute } from '@tanstack/react-router';

import { homeArt, platformChips } from '@/lib/og-art';
import { renderOgImage } from '@/lib/og.server';
import { site } from '@/lib/site';

export const Route = createFileRoute('/og.png')({
	server: {
		handlers: {
			GET: () =>
				renderOgImage({
					title: `${site.tagline.replace('Two desktops', 'Two\u00A0desktops')}.`,
					description:
						'Native AppKit views on macOS and WinUI 3 views on Windows. Keep your iOS and Android projects intact.',
					art: homeArt(),
					footer: platformChips(),
					titleSize: 62,
				}),
		},
	},
});
