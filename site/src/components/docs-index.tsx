import { Card, Cards } from 'fumadocs-ui/components/card';
import { createContext, use } from 'react';

export interface DocsIndexEntry {
	url: string;
	title: string;
	description?: string;
}

/** Every docs page with its description, provided on the overview page. */
export const DocsIndexContext = createContext<DocsIndexEntry[]>([]);

/** Cards for the pages under `prefix` (or the pages listed in `urls`), described by the guides themselves. */
export function GuideCards({ urls }: { readonly urls: string[] }) {
	const pages = use(DocsIndexContext);
	return (
		<Cards>
			{urls.map((url) => {
				const page = pages.find((entry) => entry.url === url);
				if (!page) return null;
				return (
					<Card href={page.url} key={url} title={page.title}>
						{page.description}
					</Card>
				);
			})}
		</Cards>
	);
}
