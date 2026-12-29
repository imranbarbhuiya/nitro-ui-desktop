import { docsUrl } from './guides';

function withExtension(slugs: string[], extension: string) {
	const segments = [...slugs];
	if (segments.length === 0) segments.push(`index${extension}`);
	else segments[segments.length - 1] += extension;
	return segments;
}

/** `/docs/getting-started.md`, the Markdown copy of a page. */
export function markdownUrl(slugs: string[]) {
	return docsUrl(withExtension(slugs, '.md'));
}

/** `/og/docs/getting-started.png`, the social image of a page. */
export function imageUrl(slugs: string[]) {
	return `/og/docs/${withExtension(slugs, '.png').join('/')}`;
}

export function splat(value: string | undefined) {
	return value?.split('/').filter(Boolean) ?? [];
}

/** A page's slugs from the path of its `.md` or `.png` file. The docs' own page is `index` there. */
export function fileSlugs(value: string | undefined) {
	const slugs = splat(value);
	return slugs.length === 1 && slugs[0] === 'index' ? [] : slugs;
}
