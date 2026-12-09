export const site = {
	name: 'NitroUI Desktop',
	url: 'https://nitrodesktop.com',
	description:
		'NitroUI Desktop renders NitroUI components as native desktop views. AppKit on macOS today, Windows planned. Your iOS and Android builds stay unchanged.',
	tagline: 'NitroUI apps, native on the desktop',
	npm: {
		macos: 'https://www.npmjs.com/package/nitro-ui-macos',
		desktop: 'https://www.npmjs.com/package/nitro-ui-desktop',
	},
	bench: 'https://github.com/imranbarbhuiya/nitro-ui-desktop-bench',
	nitroUi: 'https://nitro-ui.com',
} as const;

export const docsRoute = '/docs';

export function ogMeta({
	title,
	description,
	image,
	type = 'website',
}: {
	title: string;
	description?: string;
	image: string;
	/** `article` for a docs page. */
	type?: 'website' | 'article';
}) {
	const imageUrl = new URL(image, site.url).href;
	return [
		{ property: 'og:title', content: title },
		...(description ? [{ property: 'og:description', content: description }] : []),
		{ property: 'og:type', content: type },
		{ property: 'og:site_name', content: site.name },
		{ property: 'og:image', content: imageUrl },
		{ property: 'og:image:width', content: '1200' },
		{ property: 'og:image:height', content: '630' },
		{ property: 'og:image:alt', content: title },
		{ name: 'twitter:card', content: 'summary_large_image' },
		{ name: 'twitter:title', content: title },
		...(description ? [{ name: 'twitter:description', content: description }] : []),
		{ name: 'twitter:image', content: imageUrl },
		{ name: 'twitter:image:alt', content: title },
	];
}

export function canonical(pathname: string) {
	return { rel: 'canonical', href: new URL(pathname, site.url).href };
}
