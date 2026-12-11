import { ArrowRight } from 'lucide-react';
import { createContext, use } from 'react';

import { docsUrl, navTitle } from '@/lib/guides';

import { DocsLink } from './docs-link';

import type { ReactNode } from 'react';

export interface DocsIndexEntry {
	url: string;
	title: string;
	description?: string;
}

/** Every docs page with its description, provided on the overview page. */
export const DocsIndexContext = createContext<DocsIndexEntry[]>([]);

/** Cards for the pages listed in `urls`, named as the sidebar names them and described by the guides themselves. */
export function GuideCards({ urls }: { readonly urls: string[] }) {
	const pages = use(DocsIndexContext);
	return (
		<ul className="nd-cards not-prose" data-count={urls.length}>
			{urls.map((url) => {
				const page = pages.find((entry) => entry.url === url);
				if (!page) return null;
				return (
					<li key={url}>
						<DocsLink className="nd-card" href={page.url}>
							<span className="nd-card-title">
								{navTitle(page.url.slice(docsUrl([]).length + 1), page.title)}
								<ArrowRight aria-hidden />
							</span>
							{page.description ? <span className="nd-card-text">{page.description}</span> : null}
						</DocsLink>
					</li>
				);
			})}
		</ul>
	);
}

/** The overview's way in: the commands that take a new app from nothing to a running Mac window. */
export function QuickStart({ children }: { readonly children: ReactNode }) {
	return (
		<section aria-labelledby="quick-start" className="nd-quick not-prose">
			<div className="nd-quick-head">
				<h2 id="quick-start">Start here</h2>
				<p>Three commands take a new app to a window on your Mac.</p>
			</div>
			<ol className="nd-quick-steps">{children}</ol>
			<p className="nd-quick-foot">
				You need a Mac with Xcode and Bun.{' '}
				<DocsLink href="/docs/getting-started#requirements">Check the requirements</DocsLink>, or follow{' '}
				<DocsLink href="/docs/getting-started">Getting started</DocsLink> to add macOS to an app you already have.
			</p>
		</section>
	);
}

/** One command of the quick start, with what it does. The code block is written in the page as Markdown. */
export function QuickStep({
	title,
	note,
	children,
}: {
	readonly title: string;
	/** Where or when to run it, like "In a second terminal". */
	readonly note?: string;
	readonly children: ReactNode;
}) {
	return (
		<li className="nd-quick-step">
			<span className="nd-quick-title">
				{title}
				{note ? <small>{note}</small> : null}
			</span>
			<div className="nd-quick-code prose">{children}</div>
		</li>
	);
}
