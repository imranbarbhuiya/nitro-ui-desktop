import { createFileRoute, isNotFound, Link, notFound } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { staticFunctionMiddleware } from '@tanstack/start-static-server-functions';
import { useFumadocsLoader } from 'fumadocs-core/source/client';
import { DocsBody, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import { Suspense, use } from 'react';
import lastModified from 'virtual:last-modified';

import { DocsIndexContext } from '@/components/docs-index';
import { DocsArticle, DocsShell } from '@/components/docs-layout';
import { DocsNotFound } from '@/components/docs-not-found';
import { useMDXComponents } from '@/components/mdx';
import { PageActions } from '@/components/page-actions';
import { ParityContext } from '@/components/parity-map';
import { entryFor } from '@/lib/docs-entry';
import { extraGuides, githubBlobUrl, sidebarPaths } from '@/lib/guides';
import { parseParity } from '@/lib/parity';
import { canonical, ogMeta, site } from '@/lib/site';
import { source } from '@/lib/source.server';
import { docsStructuredData } from '@/lib/structured-data';
import { imageUrl, markdownUrl, splat } from '@/lib/urls';

import type { DocsIndexEntry } from '@/components/docs-index';

const loadPage = createServerFn({ method: 'GET' })
	.validator((slugs: string[]) => slugs)
	.middleware([staticFunctionMiddleware])
	.handler(async ({ data: slugs }) => {
		const page = source.getPage(slugs);
		// oxlint-disable-next-line typescript/only-throw-error -- TanStack Router's not-found signal is thrown by design.
		if (!page) throw notFound();

		// The overview lists every page with its description, so the list follows the guides.
		const index: DocsIndexEntry[] =
			slugs.length === 0
				? source
						.getPages()
						.filter((other) => other.slugs.length > 0)
						.map((other) => ({ url: other.url, title: other.data.title, description: other.data.description }))
				: [];

		// The parity page draws its tables as a map too.
		const parity =
			extraGuides[page.data.sourcePath]?.join('/') === 'parity'
				? parseParity(await page.data.getText('raw'), page.data.sourcePath)
				: [];

		return {
			url: page.url,
			slugs: page.slugs,
			collection: page.data.collection,
			entryPath: page.data.entryPath,
			sourcePath: page.data.sourcePath,
			title: page.data.title,
			description: page.data.description,
			modified: lastModified[page.data.sourcePath],
			index,
			parity,
			pageTree: await source.serializePageTree(source.getPageTree()),
		};
	});

export const Route = createFileRoute('/docs/$')({
	component: Page,
	notFoundComponent: DocsNotFound,
	loader: async ({ params }) => {
		const slugs = splat(params._splat);
		const data = await loadPage({ data: slugs }).catch((error: unknown) => {
			// A page's data is a prerendered file, and a path with no page has none: in the built site, asking for it
			// fails the same way a dropped connection or a file from an older build does. So only a path the sidebar
			// doesn't list is "not found"; a page that exists and didn't load is an error the reader can retry.
			if (isNotFound(error) || sidebarPaths().has(slugs.join('/'))) throw error;
			// oxlint-disable-next-line typescript/only-throw-error -- TanStack Router's not-found signal is thrown by design.
			throw notFound();
		});
		await entryFor(data)?.preload();
		return data;
	},
	head: ({ loaderData }) =>
		loaderData
			? {
					meta: [
						{ title: `${loaderData.title} | ${site.name}` },
						...(loaderData.description ? [{ name: 'description', content: loaderData.description }] : []),
						...ogMeta({
							title: `${loaderData.title} | ${site.name}`,
							description: loaderData.description,
							image: imageUrl(loaderData.slugs),
							type: 'article',
						}),
					],
					links: [
						canonical(loaderData.url),
						{ rel: 'alternate', type: 'text/markdown', href: markdownUrl(loaderData.slugs) },
					],
					scripts: [
						docsStructuredData({
							title: loaderData.title,
							description: loaderData.description,
							url: loaderData.url,
							slugs: loaderData.slugs,
							image: imageUrl(loaderData.slugs),
							modified: loaderData.modified,
						}),
					],
				}
			: // A docs path with no page: say so in the tab, and keep it out of search results.
				{ meta: [{ title: `Page not found | ${site.name}` }, { name: 'robots', content: 'noindex' }] },
});

function Content({ data }: { readonly data: ReturnType<typeof Route.useLoaderData> }) {
	const entry = entryFor(data);
	if (!entry) throw new Error(`unknown page: ${data.entryPath}`);

	const { toc } = use(entry.load());
	const Body = entry.body;
	const markdown = markdownUrl(data.slugs);
	const github = githubBlobUrl(data.sourcePath);

	return (
		<DocsArticle source={{ path: data.sourcePath, githubUrl: github }} toc={toc}>
			<DocsTitle>{data.title}</DocsTitle>
			<PageActions githubUrl={github} markdownUrl={markdown} />
			<DocsBody className={data.collection === 'guides' ? 'nd-guide' : undefined}>
				<DocsIndexContext value={data.index}>
					<ParityContext value={data.parity}>
						<Body components={useMDXComponents()} />
					</ParityContext>
				</DocsIndexContext>
			</DocsBody>
		</DocsArticle>
	);
}

function Page() {
	const data = useFumadocsLoader(Route.useLoaderData());

	return (
		<DocsShell tree={data.pageTree}>
			<Link hidden to={markdownUrl(data.slugs)} />
			<Suspense>
				<Content data={data} />
			</Suspense>
		</DocsShell>
	);
}
