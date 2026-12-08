import { createFileRoute } from '@tanstack/react-router';

import { folders } from '@/lib/guides';
import { docsArt, parityArt } from '@/lib/og-art';
import { renderOgImage } from '@/lib/og.server';
import { parseParity } from '@/lib/parity';
import { source } from '@/lib/source.server';
import { slugsFromImageUrl, splat } from '@/lib/urls';

export const Route = createFileRoute('/og/docs/{$}.png')({
	server: {
		handlers: {
			GET: async ({ params }) => {
				const slugs = slugsFromImageUrl(splat(params._splat));
				const page = source.getPage(slugs);
				if (!page) return new Response('Not found', { status: 404 });
				const [folder, child] = slugs;
				const section = child && folder ? folders[folder]?.title : undefined;
				return renderOgImage({
					title: page.data.title,
					description: page.data.description,
					crumbs: section ? ['Docs', section] : ['Docs'],
					art:
						slugs.join('/') === 'parity'
							? parityArt(parseParity(await page.data.getText('raw'), page.data.sourcePath).map((row) => row.status))
							: docsArt(slugs),
				});
			},
		},
	},
});
