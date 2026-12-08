import { buttonVariants } from 'fumadocs-ui/components/ui/button';
import { MarkdownCopyButton, ViewOptionsPopover } from 'fumadocs-ui/layouts/docs/page';

import { site } from '@/lib/site';

/** The prompt handed to an assistant: read the page's Markdown copy, which carries absolute links. */
export function assistantPrompt(markdownUrl: string) {
	return `Read ${new URL(markdownUrl, site.url).href}, I want to ask questions about it.`;
}

/** Copy the page as Markdown, ask Claude about it, or open it elsewhere. */
export function PageActions({ markdownUrl, githubUrl }: { readonly markdownUrl: string; readonly githubUrl: string }) {
	const pageUrl = new URL(markdownUrl, site.url).href;

	return (
		<div className="nd-page-actions">
			<MarkdownCopyButton markdownUrl={markdownUrl}>Copy as Markdown</MarkdownCopyButton>
			<a
				className={buttonVariants({ variant: 'secondary', size: 'sm', className: 'gap-2' })}
				href={`https://claude.ai/new?${new URLSearchParams({ q: assistantPrompt(markdownUrl) })}`}
				rel="noreferrer noopener"
				target="_blank"
			>
				<ClaudeMark />
				Open in Claude
			</a>
			<ViewOptionsPopover githubUrl={githubUrl} markdownUrl={markdownUrl} pageUrl={pageUrl}>
				More
			</ViewOptionsPopover>
		</div>
	);
}

function ClaudeMark() {
	return (
		<svg aria-hidden className="size-3.5 text-fd-muted-foreground" fill="currentColor" viewBox="0 0 24 24">
			<path d="M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z" />
		</svg>
	);
}
