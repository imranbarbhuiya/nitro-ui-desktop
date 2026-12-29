import { Link, useRouter } from '@tanstack/react-router';
import { TanstackProvider } from 'fumadocs-core/framework/tanstack';
import { useSidebar as useSidebarState } from 'fumadocs-ui/components/sidebar/base';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { DocsPage, EditOnGitHub, useDocsPage } from 'fumadocs-ui/layouts/docs/page';
import { Sidebar, SidebarProvider, SidebarTrigger, useSidebar } from 'fumadocs-ui/layouts/docs/slots/sidebar';
import { useEffect } from 'react';
import lastModified from 'virtual:last-modified';

import { repositoryUrl } from '@/lib/guides';
import { baseOptions } from '@/lib/layout.shared';
import { site } from '@/lib/site';

import type { Framework } from 'fumadocs-core/framework';
import type * as PageTree from 'fumadocs-core/page-tree';
import type { TOCItemType } from 'fumadocs-core/toc';
import type { SidebarProps } from 'fumadocs-ui/layouts/docs/slots/sidebar';
import type { ComponentProps, ReactNode } from 'react';

/**
 * Fumadocs' router link, but current only on its own page. The router's default marks a link current on every page
 * under it, which left `aria-current="page"` on "Overview" (`/docs`) across the docs.
 */
const ExactLink: NonNullable<Framework['Link']> = ({ href = '', prefetch = true, ...props }) => {
	const router = useRouter();
	if (href.startsWith('#')) return <a href={href} {...props} />;
	const [target = '', hash] = href.split('#');
	const query = target.indexOf('?');
	return (
		<Link
			activeOptions={{ exact: true, includeSearch: false }}
			hash={hash}
			preload={prefetch ? 'intent' : false}
			search={query === -1 ? undefined : router.options.parseSearch(target.slice(query))}
			to={query === -1 ? target : target.slice(0, query)}
			{...props}
		/>
	);
};

/** The sidebar inside a navigation landmark, which the `<aside>` it draws is not. */
function NavSidebar(props: SidebarProps) {
	return (
		<nav aria-label="Docs" className="nd-docs-nav">
			<Sidebar {...props} />
		</nav>
	);
}

/**
 * Fumadocs names both sidebar buttons "Collapse Sidebar" whether the sidebar is open or not. This names them for
 * what a press does.
 */
function SidebarButtonLabels() {
	const { collapsed } = useSidebarState();
	useEffect(() => {
		for (const button of document.querySelectorAll('button[aria-controls="nd-sidebar"]')) {
			button.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
		}
	}, [collapsed]);
	return null;
}

/** The docs layout every docs page and the docs' own "not found" page share. */
export function DocsShell({ tree, children }: { readonly tree: PageTree.Root; readonly children: ReactNode }) {
	return (
		<TanstackProvider Link={ExactLink}>
			<DocsLayout
				{...baseOptions()}
				slots={{ sidebar: { provider: SidebarProvider, root: NavSidebar, trigger: SidebarTrigger, useSidebar } }}
				tree={tree}
			>
				<SidebarButtonLabels />
				{children}
			</DocsLayout>
		</TanstackProvider>
	);
}

/** The landing page's footer, slimmed down: who makes what, the project's links, and the licence. */
function DocsFooter() {
	return (
		<footer className="nd-docs-footer">
			<p>
				<a href={site.nitroUi}>NitroUI</a> is made by Margelo. NitroUI Desktop is maintained independently.
			</p>
			<nav aria-label="Footer">
				<a href={repositoryUrl}>GitHub</a>
				<a href={site.npm.macos}>nitro-ui-macos on npm</a>
				<a href={site.npm.windows}>nitro-ui-windows on npm</a>
				<a href={site.npm.desktop}>nitro-ui-desktop on npm</a>
				<a href={`${repositoryUrl}/blob/main/LICENSE`}>MIT License</a>
			</nav>
		</footer>
	);
}

/** Fumadocs' page container (`<main>` around the `<article>`), with the site footer under the article. */
function PageContainer({ className, children, ...props }: ComponentProps<'article'>) {
	const { full } = useDocsPage();
	return (
		<main className="grid [grid-area:main] justify-items-center content-start" data-layout-main="">
			<article
				data-full={full}
				data-layout-content=""
				{...props}
				className={`flex flex-col min-w-0 w-full max-w-[900px] px-4 py-6 gap-4 md:px-6 md:pt-8 xl:px-8 xl:pt-14 md:in-data-[sidebar-collapsed=true]:pt-16 xl:in-data-[sidebar-collapsed=true]:pt-14 ${className ?? ''}`}
				id="nd-page"
			>
				{children}
			</article>
			<DocsFooter />
		</main>
	);
}

const dateFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', dateStyle: 'long' });

/** When the page's source last changed, and the link to change it. */
function PageMeta({ sourcePath, githubUrl }: { readonly sourcePath: string; readonly githubUrl: string }) {
	// `YYYY-MM-DD`, from the page's last commit; absent in a checkout without history.
	const date = lastModified[sourcePath];
	return (
		<div className="nd-page-meta">
			{date ? (
				<p>
					Last updated <time dateTime={date}>{dateFormat.format(new Date(`${date}T00:00:00Z`))}</time>
				</p>
			) : null}
			<EditOnGitHub className="-ms-2 border-transparent bg-transparent text-fd-muted-foreground" href={githubUrl} />
		</div>
	);
}

/**
 * A docs page inside the layout: its "On this page" list as a navigation landmark, the previous and next links, the
 * site footer, and, for a page with a source file, when it last changed.
 */
export function DocsArticle({
	toc,
	source,
	children,
}: {
	readonly toc?: TOCItemType[];
	/** The file the page is written in, and its page on GitHub. Left out on a page with no file, like "not found". */
	readonly source?: { path: string; githubUrl: string };
	readonly children: ReactNode;
}) {
	return (
		<DocsPage
			breadcrumb={{ enabled: source !== undefined }}
			footer={{ enabled: source !== undefined, className: 'nd-page-nav' }}
			slots={{ container: PageContainer }}
			tableOfContent={{ container: { role: 'navigation', 'aria-labelledby': 'toc-title' } }}
			tableOfContentPopover={{ container: { role: 'navigation', 'aria-label': 'On this page' } }}
			toc={toc}
		>
			{children}
			{source ? <PageMeta githubUrl={source.githubUrl} sourcePath={source.path} /> : null}
		</DocsPage>
	);
}
