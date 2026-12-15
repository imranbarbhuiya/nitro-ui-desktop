import { folders, repositoryUrl } from './guides';
import { site } from './site';

/** A JSON-LD block for a route's `head().scripts`. `<` is escaped so page text can't close the script. */
function jsonLd(data: object) {
	return { type: 'application/ld+json', children: JSON.stringify(data).replaceAll('<', '\\u003c') };
}

const absolute = (pathname: string) => new URL(pathname, site.url).href;

/** The home page: the site, and the project it documents. */
export function homeStructuredData() {
	return jsonLd({
		'@context': 'https://schema.org',
		'@graph': [
			{ '@type': 'WebSite', name: site.name, url: site.url, description: site.description },
			{
				'@type': 'SoftwareSourceCode',
				name: site.name,
				description: site.description,
				url: site.url,
				codeRepository: repositoryUrl,
				programmingLanguage: ['TypeScript', 'Swift', 'C++'],
				runtimePlatform: ['macOS', 'Windows'],
				license: 'https://opensource.org/licenses/MIT',
			},
		],
	});
}

/** A docs page: the article, and where it sits under Docs. */
export function docsStructuredData({
	title,
	description,
	url,
	slugs,
	image,
	modified,
}: {
	title: string;
	description?: string;
	url: string;
	slugs: readonly string[];
	image: string;
	/** When the page's source last changed (`YYYY-MM-DD`), from `virtual:last-modified`. */
	modified?: string;
}) {
	const [folder, child] = slugs;
	const section = child && folder ? folders[folder] : undefined;
	const trail = [
		{ name: 'Docs', url: '/docs' },
		...(section ? [{ name: section.title, url: `/docs/${folder}` }] : []),
		...(slugs.length > 0 ? [{ name: title, url }] : []),
	];
	return jsonLd({
		'@context': 'https://schema.org',
		'@graph': [
			{
				'@type': 'TechArticle',
				headline: title,
				...(description ? { description } : {}),
				url: absolute(url),
				image: absolute(image),
				...(modified ? { dateModified: modified } : {}),
				isPartOf: { '@type': 'WebSite', name: site.name, url: site.url },
			},
			{
				'@type': 'BreadcrumbList',
				itemListElement: trail.map((item, index) => ({
					'@type': 'ListItem',
					position: index + 1,
					name: item.name,
					item: absolute(item.url),
				})),
			},
		],
	});
}
