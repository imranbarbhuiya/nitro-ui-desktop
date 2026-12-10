import { createFileRoute, Link, notFound } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { staticFunctionMiddleware } from '@tanstack/start-static-server-functions';
import { useFumadocsLoader } from 'fumadocs-core/source/client';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { DocsBody, DocsPage, DocsTitle, EditOnGitHub } from 'fumadocs-ui/layouts/docs/page';
import { Suspense, use } from 'react';

import { DocsIndexContext } from '@/components/docs-index';
import { useMDXComponents } from '@/components/mdx';
import { NotFound } from '@/components/not-found';
import { PageActions } from '@/components/page-actions';
import { ParityContext } from '@/components/parity-map';
import { guides, sitePages } from '@/lib/collections';
import { extraGuides, githubBlobUrl } from '@/lib/guides';
import { baseOptions } from '@/lib/layout.shared';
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
			index,
			parity,
			pageTree: await source.serializePageTree(source.getPageTree()),
		};
	});

export const Route = createFileRoute('/docs/$')({
	component: Page,
	notFoundComponent: NotFound,
	loader: async ({ params }) => {
		const data = await loadPage({ data: splat(params._splat) }).catch(() => {
			// A path with no page has no prerendered data to load.
			// oxlint-disable-next-line typescript/only-throw-error -- TanStack Router's not-found signal is thrown by design.
			throw notFound();
		});
		await entryFor(data.collection, data.entryPath)?.preload();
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
						}),
					],
				}
			: {},
});

function entryFor(collection: 'guides' | 'site', path: string) {
	return (collection === 'guides' ? guides : sitePages).get(path);
}

function Content({ data }: { readonly data: ReturnType<typeof Route.useLoaderData> }) {
	const entry = entryFor(data.collection, data.entryPath);
	if (!entry) throw new Error(`unknown page: ${data.entryPath}`);

	const { toc } = use(entry.load());
	const Body = entry.body;
	const markdown = markdownUrl(data.slugs);
	const github = githubBlobUrl(data.sourcePath);

	return (
		<DocsPage toc={toc}>
			<DocsTitle>{data.title}</DocsTitle>
			<PageActions githubUrl={github} markdownUrl={markdown} />
			<DocsBody className={data.collection === 'guides' ? 'nd-guide' : undefined}>
				<DocsIndexContext value={data.index}>
					<ParityContext value={data.parity}>
						<Body components={useMDXComponents()} />
					</ParityContext>
				</DocsIndexContext>
			</DocsBody>
			{/* A quiet link under the page rather than a full-width bar; the negative margin lines its icon up with the text. */}
			<EditOnGitHub
				className="-ms-2 self-start border-transparent bg-transparent text-fd-muted-foreground"
				href={github}
			/>
		</DocsPage>
	);
}

function Page() {
	const data = useFumadocsLoader(Route.useLoaderData());

	return (
		<DocsLayout {...baseOptions()} tree={data.pageTree}>
			<Link hidden to={markdownUrl(data.slugs)} />
			<Suspense>
				<Content data={data} />
			</Suspense>
		</DocsLayout>
	);
}
