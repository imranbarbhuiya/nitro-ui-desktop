import { createFileRoute } from '@tanstack/react-router';

import { docsLlms, source } from '@/lib/source.server';
import { slugsFromMarkdownUrl, splat } from '@/lib/urls';

export const Route = createFileRoute('/docs/{$}.md')({
	server: {
		handlers: {
			GET: async ({ params }) => {
				const page = source.getPage(slugsFromMarkdownUrl(splat(params._splat)));
				if (!page) return new Response('Not found', { status: 404 });
				return new Response(await docsLlms.page(page), {
					headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
				});
			},
		},
	},
});
