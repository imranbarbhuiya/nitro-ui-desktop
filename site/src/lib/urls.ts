import { docsUrl } from './guides';

function withExtension(slugs: string[], extension: string) {
	const segments = [...slugs];
	if (segments.length === 0) segments.push(`index${extension}`);
	else segments[segments.length - 1] += extension;
	return segments;
}

function withoutExtension(segments: string[], extension: string) {
	const out = segments.filter(Boolean);
	const last = out.at(-1);
	if (last?.endsWith(extension)) out[out.length - 1] = last.slice(0, -extension.length);
	if (out.length === 1 && out[0] === 'index') out.pop();
	return out;
}

/** `/docs/getting-started.md`, the Markdown copy of a page. */
export function markdownUrl(slugs: string[]) {
	return docsUrl(withExtension(slugs, '.md'));
}

export function slugsFromMarkdownUrl(segments: string[]) {
	return withoutExtension(segments, '.md');
}

/** `/og/docs/getting-started.png`, the social image of a page. */
export function imageUrl(slugs: string[]) {
	return `/og/docs/${withExtension(slugs, '.png').join('/')}`;
}

export function slugsFromImageUrl(segments: string[]) {
	return withoutExtension(segments, '.png');
}

export function splat(value: string | undefined) {
	return value?.split('/').filter(Boolean) ?? [];
}
