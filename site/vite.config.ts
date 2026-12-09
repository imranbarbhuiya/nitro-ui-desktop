import tailwindcss from '@tailwindcss/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import react from '@vitejs/plugin-react';
import { remarkStructureDefaultOptions } from 'fumadocs-core/mdx-plugins';
import { fumadocsMdx } from 'fumadocs-mdx/vite';
import { defineConfig } from 'vite';

import { listGuideFiles, listSitePages } from './vite/guide-files.ts';
import { guideImports } from './vite/guide-imports.ts';
import { lastModified } from './vite/last-modified.ts';
import { projectData } from './vite/project-data.ts';
import { rehypeParityMap } from './vite/rehype-parity.ts';
import { rehypeControlPreview, remarkGuideLinks, remarkGuideTitle, repoRoot } from './vite/remark-guides.ts';
import { rehypeCodeOptions } from './vite/twoslash.ts';

// Pages that no link points at: the Markdown copy, OG image and search index of every docs page.
const docsPaths = [
	...(await listSitePages()).map((page) => page.slug),
	...(await listGuideFiles()).map((guide) => guide.slugs.join('/')),
];
const pages = [
	'/',
	'/docs',
	'/404',
	'/og.png',
	'/favicon.ico',
	'/apple-touch-icon.png',
	'/llms.txt',
	'/llms-full.txt',
	'/robots.txt',
	'/sitemap.xml',
	'/api/search.json',
	...docsPaths.flatMap((slug) => [
		slug ? `/docs/${slug}` : '/docs',
		slug ? `/docs/${slug}.md` : '/docs/index.md',
		slug ? `/og/docs/${slug}.png` : '/og/docs/index.png',
	]),
];

export default defineConfig({
	plugins: [
		guideImports(),
		projectData(),
		lastModified(),
		fumadocsMdx({
			globalOptions: {
				mdxOptions: {
					remarkPlugins: (defaults) => [remarkGuideLinks, ...defaults, remarkGuideTitle],
					rehypePlugins: (defaults) => [...defaults, rehypeControlPreview, rehypeParityMap],
					rehypeCodeOptions: rehypeCodeOptions(),
					// A component such as `<GuideCards />` would be indexed for search as its own tag; index text only.
					remarkStructureOptions: {
						types: remarkStructureDefaultOptions.types.filter((type) => type !== 'mdxJsxFlowElement'),
					},
				},
			},
		}),
		tailwindcss(),
		tanstackStart({
			prerender: {
				enabled: true,
				crawlLinks: true,
				autoSubfolderIndex: false,
				failOnError: true,
				// A link to a heading is the same page; crawl it once.
				filter: (page) => !page.path.includes('#'),
			},
			pages: [...new Set(pages)].map((path) => ({ path })),
		}),
		react(),
	],
	resolve: {
		tsconfigPaths: true,
	},
	preview: {
		// The prerender fetches pages from Vite's preview server. With "localhost", Node tries ::1 for
		// only 250 ms before falling back to 127.0.0.1, so a busy machine fails the build.
		host: '127.0.0.1',
	},
	server: {
		fs: {
			// The guides are read from the package that ships them on npm.
			allow: [repoRoot],
		},
	},
});
