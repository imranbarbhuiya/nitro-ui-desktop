import { createFileRoute } from '@tanstack/react-router';

import { site } from '@/lib/site';
import { source } from '@/lib/source.server';

export const Route = createFileRoute('/sitemap.xml')({
	server: {
		handlers: {
			GET: () => {
				const urls = ['/', ...source.getPages().map((page) => page.url)].map(
					(pathname) => `  <url><loc>${new URL(pathname, site.url).href}</loc></url>`,
				);
				return new Response(
					`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`,
					{ headers: { 'Content-Type': 'application/xml; charset=utf-8' } },
				);
			},
		},
	},
});
