import { createFileRoute } from '@tanstack/react-router';
import lastModified from 'virtual:last-modified';

import { site } from '@/lib/site';
import { source } from '@/lib/source.server';

/** The home page's route file. `vite/last-modified.ts` dates the pages by their source's path. */
const homeSource = 'site/src/routes/index.tsx';

export const Route = createFileRoute('/sitemap.xml')({
	server: {
		handlers: {
			GET: () => {
				const pages = [
					{ url: '/', date: lastModified[homeSource] },
					...source.getPages().map((page) => ({ url: page.url, date: lastModified[page.data.sourcePath] })),
				];
				const urls = pages.map(
					({ url, date }) =>
						`  <url><loc>${new URL(url, site.url).href}</loc>${date ? `<lastmod>${date}</lastmod>` : ''}</url>`,
				);
				return new Response(
					`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`,
					{ headers: { 'Content-Type': 'application/xml; charset=utf-8' } },
				);
			},
		},
	},
});
