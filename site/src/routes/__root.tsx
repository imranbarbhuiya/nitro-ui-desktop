import funnelDisplay from '@fontsource-variable/funnel-display/files/funnel-display-latin-wght-normal.woff2?url';
import funnelSans from '@fontsource-variable/funnel-sans/files/funnel-sans-latin-wght-normal.woff2?url';
import geistMono from '@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2?url';
import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router';
import { RootProvider } from 'fumadocs-ui/provider/tanstack';
import { lazy } from 'react';

import { RoutePending } from '@/components/route-pending';
import { ogMeta, site } from '@/lib/site';
import appCss from '@/styles/app.css?url';

// The fonts every page shows above the fold, fetched alongside the stylesheet instead of after it.
// Loaded the first time someone opens search, not on every page.
const SearchDialog = lazy(() => import('@/components/search'));

const fonts = [funnelSans, funnelDisplay, geistMono].map((href) => ({
	rel: 'preload',
	href,
	as: 'font',
	type: 'font/woff2',
	crossOrigin: 'anonymous' as const,
}));

export const Route = createRootRoute({
	head: ({ matches }) => ({
		meta: [
			// oxlint-disable-next-line unicorn/text-encoding-identifier-case -- An HTML charset label, which the standard spells "utf-8"; the rule is about encoding names passed to JavaScript APIs.
			{ charSet: 'utf-8' },
			{ name: 'viewport', content: 'width=device-width, initial-scale=1' },
			{ title: `${site.name}: ${site.tagline}` },
			{ name: 'description', content: site.description },
			...ogMeta({
				title: `${site.name}: ${site.tagline}`,
				description: site.description,
				image: '/og.png',
				// The last match is the page being shown.
				url: matches.at(-1)?.pathname,
			}),
		],
		links: [
			{ rel: 'stylesheet', href: appCss },
			...fonts,
			{ rel: 'icon', href: '/favicon.ico', sizes: '32x32' },
			{ rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
			{ rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
			{ rel: 'manifest', href: '/site.webmanifest' },
			{ rel: 'alternate', type: 'text/plain', href: '/llms.txt', title: 'Docs for language models' },
		],
	}),
	component: RootComponent,
});

function RootComponent() {
	return (
		<html lang="en" suppressHydrationWarning>
			<head>
				<HeadContent />
				{/* Here rather than in `meta`, which keeps only one tag per name. */}
				<meta content="#1d2027" media="(prefers-color-scheme: dark)" name="theme-color" />
				<meta content="#f5f4ef" media="(prefers-color-scheme: light)" name="theme-color" />
			</head>
			<body className="flex min-h-screen flex-col">
				<RoutePending />
				<RootProvider search={{ SearchDialog, preload: false }}>
					<Outlet />
				</RootProvider>
				<Scripts />
			</body>
		</html>
	);
}
