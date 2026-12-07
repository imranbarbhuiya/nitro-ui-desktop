import { createFileRoute } from '@tanstack/react-router';

import { renderOgImage } from '@/lib/og.server';
import { source } from '@/lib/source.server';
import { slugsFromImageUrl, splat } from '@/lib/urls';

export const Route = createFileRoute('/og/docs/{$}.png')({
	server: {
		handlers: {
			GET: ({ params }) => {
				const page = source.getPage(slugsFromImageUrl(splat(params._splat)));
				if (!page) return new Response('Not found', { status: 404 });
				return renderOgImage({ title: page.data.title, description: page.data.description, label: 'Docs' });
			},
		},
	},
});
