/**
 * Where the shipped guides live and how their files map to site URLs. Shared by the build-time Markdown transform,
 * the docs checks and the content source, so a file, its URL and its sidebar entry can't disagree.
 */

export const repository = 'imranbarbhuiya/nitro-ui-desktop';
export const repositoryUrl = `https://github.com/${repository}`;
export const branch = 'main';

/** The package that ships the guides, relative to the repository root. */
export const guidesPackage = 'packages/nitro-ui-macos';
/** The guides folder, relative to the repository root. */
export const guidesDir = `${guidesPackage}/docs`;
/** Files outside the guides folder that are rendered as docs pages, relative to the repository root. */
export const extraGuides: Partial<Record<string, string[]>> = {
	[`${guidesPackage}/PARITY.md`]: ['parity'],
};

/**
 * Descriptions the site shows instead of a guide's first paragraph, where that paragraph is too long for a search
 * result or a link preview.
 */
export const descriptions: Partial<Record<string, string>> = {
	[`${guidesPackage}/PARITY.md`]:
		'Every member of every Nitrogen spec in NitroUI, and how nitro-ui-macos supports it compared with iOS.',
};

/**
 * Names the sidebar, the overview's cards and the previous and next links use instead of a page's title, where the
 * title is much longer than its neighbours'. Keyed by the page's path under `/docs/`.
 */
export const navTitles: Partial<Record<string, string>> = {
	parity: 'Feature parity',
};

/** The slugs of a guide from its path relative to the repository root, or `undefined` when it isn't a guide. */
export function guideSlugs(repoPath: string): string[] | undefined {
	const extra = extraGuides[repoPath];
	if (extra) return extra;
	if (!repoPath.startsWith(`${guidesDir}/`) || !repoPath.endsWith('.md')) return undefined;
	const segments = repoPath.slice(guidesDir.length + 1, -'.md'.length).split('/');
	if (segments.at(-1) === 'index') segments.pop();
	return segments;
}

export function docsUrl(slugs: string[]) {
	return slugs.length === 0 ? '/docs' : `/docs/${slugs.join('/')}`;
}

export function githubBlobUrl(repoPath: string) {
	return `${repositoryUrl}/blob/${branch}/${repoPath}`;
}

export function githubRawUrl(repoPath: string) {
	return `https://raw.githubusercontent.com/${repository}/${branch}/${repoPath}`;
}

interface SidebarGroup {
	title: string;
	/** Page slugs, in order. A folder entry (like `desktop-apis`) lists its own pages in `folders`. */
	pages: string[];
}

/**
 * The docs sidebar. Every guide must appear here, either as a page or inside a folder; the docs check fails otherwise.
 * `index` is the site-authored overview at `/docs`.
 */
export const sidebar: SidebarGroup[] = [
	{ title: 'Start', pages: ['index', 'getting-started', 'cli', 'configuration'] },
	{
		title: 'Guides',
		pages: ['macos-only-code', 'widgets', 'native-modules', 'building-and-distributing', 'agent-driven-testing'],
	},
	{ title: 'API', pages: ['desktop-apis', 'controls'] },
	{ title: 'Reference', pages: ['parity', 'benchmark', 'packages', 'troubleshooting'] },
];

/** Folders shown as collapsible groups; the folder's `index.md` is its own page. */
export const folders: Partial<Record<string, { title: string; pages: string[] }>> = {
	'desktop-apis': {
		title: 'Desktop APIs',
		pages: [
			'index',
			'windows',
			'menus',
			'tray',
			'dialogs',
			'clipboard',
			'notifications',
			'shell',
			'app',
			'shortcuts',
			'interactions',
		],
	},
	controls: {
		title: 'Controls',
		pages: [
			'index',
			'button',
			'segmented-control',
			'switch',
			'checkbox',
			'radio-group',
			'slider',
			'stepper',
			'progress-indicator',
			'pop-up-button',
			'combo-box',
			'search-field',
			'date-picker',
			'color-well',
			'source-list',
			'window-toolbar',
		],
	},
};

/** What the navigation calls the page at `path` (its path under `/docs/`), given the page's own title. */
export function navTitle(path: string, title: string) {
	return folders[path]?.title ?? navTitles[path] ?? title;
}

/** Every URL path (without `/docs/`) that the sidebar lists, pages and folder pages alike. */
export function sidebarPaths(): Set<string> {
	const paths = new Set<string>();
	for (const group of sidebar) {
		for (const page of group.pages) {
			paths.add(page === 'index' ? '' : page);
			const folder = folders[page];
			if (!folder) continue;
			for (const child of folder.pages) paths.add(child === 'index' ? page : `${page}/${child}`);
		}
	}
	return paths;
}
