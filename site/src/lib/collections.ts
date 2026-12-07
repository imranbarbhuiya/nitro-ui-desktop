import { defineCollections } from 'fumadocs-mdx/macro';

/** The guides that ship on npm, compiled straight from the package. Bodies load when a page renders. */
export const guides = defineCollections({
	type: 'doc',
	dir: '../packages/nitro-ui-macos',
	files: ['docs/**/*.md', 'PARITY.md'],
	postprocess: { includeProcessedMarkdown: true },
});

/** Pages written for the site only, like the `/docs` overview. */
export const sitePages = defineCollections({
	type: 'doc',
	dir: 'content/docs',
	files: ['**/*.mdx'],
	postprocess: { includeProcessedMarkdown: true },
});
