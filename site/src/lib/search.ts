/**
 * The docs search: the shape of the index prerendered at `/api/search.json`, and the search that runs over it in the
 * browser. A page whose title matches comes first, a page's hits are listed in the order they appear on it, and a
 * word that matches nothing is tried again as a typo of a word the docs do use.
 */

/** A page's text under one heading: the heading's id (`''` before the first heading), its text, and the text. */
export type SearchSection = [id: string, heading: string, text: string];

export interface SearchPage {
	url: string;
	title: string;
	description?: string;
	/** The sidebar group or folder the page is in, like `Guides` or `Controls`. */
	group?: string;
	sections: SearchSection[];
}

/** The sidebar as plain data, for the page shown when a docs path has no page. */
export interface NavNode {
	kind: 'separator' | 'page' | 'folder';
	name: string;
	url?: string;
	children?: NavNode[];
}

export interface SearchIndex {
	nav: NavNode[];
	pages: SearchPage[];
}

export interface SearchHit {
	id: string;
	url: string;
	type: 'page' | 'heading' | 'text';
	content: string;
	breadcrumbs?: string[];
}

const wordPattern = /[a-z\d]+/g;

export function wordsOf(text: string): string[] {
	return text.toLowerCase().match(wordPattern) ?? [];
}

/** How well a word of the query matches a text: as a whole word, the start of one, or somewhere inside one. */
type Quality = 0 | 1 | 2 | 3;

interface Term {
	/** The words to look for: the typed word, or the docs' words it is probably a typo of. */
	words: string[];
	whole: RegExp;
	start: RegExp;
}

function escape(text: string) {
	return text.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);
}

/** A word without its plural ending, so `menu` and `menus` count as the same word. */
function singular(word: string) {
	return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

function term(words: string[]): Term {
	const any = words.map((word) => escape(singular(word))).join('|');
	return {
		words: words.map((word) => singular(word)),
		whole: new RegExp(String.raw`(?<![a-z\d])(?:${any})s?(?![a-z\d])`),
		start: new RegExp(String.raw`(?<![a-z\d])(?:${any})`),
	};
}

function quality(text: string, { words, whole, start }: Term): Quality {
	if (!words.some((word) => text.includes(word))) return 0;
	if (whole.test(text)) return 3;
	return start.test(text) ? 2 : 1;
}

/** Edits between two words, where swapping two neighbouring letters counts as one; stops counting past `limit`. */
function editDistance(a: string, b: string, limit: number) {
	if (Math.abs(a.length - b.length) > limit) return limit + 1;
	let twoBack: number[] = [];
	let back = Array.from({ length: b.length + 1 }, (_, index) => index);
	for (let i = 1; i <= a.length; i++) {
		const row = [i];
		let best = i;
		for (let j = 1; j <= b.length; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			let value = Math.min(back[j] + 1, row[j - 1] + 1, back[j - 1] + cost);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
				value = Math.min(value, twoBack[j - 2] + 1);
			}
			row.push(value);
			best = Math.min(best, value);
		}
		if (best > limit) return limit + 1;
		twoBack = back;
		back = row;
	}
	return back[b.length];
}

interface PreparedSection {
	id: string;
	heading: string;
	text: string;
	lowerHeading: string;
	lowerText: string;
}

interface PreparedPage {
	page: SearchPage;
	lowerTitle: string;
	sections: PreparedSection[];
}

interface Prepared {
	pages: PreparedPage[];
	/** Every word the docs use, with how often. */
	vocabulary: Map<string, number>;
}

const prepared = new WeakMap<SearchIndex, Prepared>();

function prepare(index: SearchIndex): Prepared {
	const cached = prepared.get(index);
	if (cached) return cached;
	const vocabulary = new Map<string, number>();
	const count = (text: string) => {
		for (const word of wordsOf(text)) vocabulary.set(word, (vocabulary.get(word) ?? 0) + 1);
	};
	const pages = index.pages.map((page) => {
		count(page.title);
		return {
			page,
			lowerTitle: page.title.toLowerCase(),
			sections: page.sections.map(([id, heading, text]) => {
				count(heading);
				count(text);
				return { id, heading, text, lowerHeading: heading.toLowerCase(), lowerText: text.toLowerCase() };
			}),
		};
	});
	const result = { pages, vocabulary };
	prepared.set(index, result);
	return result;
}

/** The docs' words a typed word is most likely a typo of, or the word itself when the docs use it. */
function resolve(word: string, vocabulary: Map<string, number>): string[] {
	for (const known of vocabulary.keys()) if (known.includes(word)) return [word];
	const limit = word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0;
	if (limit === 0) return [word];
	const close: { word: string; distance: number; uses: number }[] = [];
	for (const [known, uses] of vocabulary) {
		// Against the whole word, and against its start, for a typo in a word that is still being typed.
		const distance = Math.min(
			editDistance(word, known, limit),
			known.length > word.length ? editDistance(word, known.slice(0, word.length), limit) : limit + 1,
		);
		if (distance <= limit) close.push({ word: known, distance, uses });
	}
	if (close.length === 0) return [word];
	close.sort((a, b) => a.distance - b.distance || b.uses - a.uses);
	return close.slice(0, 3).map((entry) => entry.word);
}

const titleWeight = [0, 400, 700, 1_000] as const;
const headingWeight = [0, 10, 20, 30] as const;
const textWeight = [0, 3, 6, 8] as const;

/** The text around the first word that matched, cut at word boundaries. */
function snippet(text: string, lower: string, terms: Term[]) {
	let at = -1;
	for (const { words } of terms) {
		for (const word of words) {
			const found = lower.indexOf(word);
			if (found !== -1 && (at === -1 || found < at)) at = found;
		}
	}
	if (at === -1 || text.length <= 160) return text.slice(0, 160) + (text.length > 160 ? '…' : '');
	let start = Math.max(0, at - 50);
	if (start > 0) start = text.indexOf(' ', start) + 1;
	let end = Math.min(text.length, start + 160);
	if (end < text.length) end = Math.max(text.lastIndexOf(' ', end), start + 80);
	return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

const pageLimit = 8;
const hitsPerPage = 4;

export function searchDocs(index: SearchIndex, query: string): SearchHit[] {
	const { pages, vocabulary } = prepare(index);
	const typed = wordsOf(query);
	if (typed.length === 0) return [];
	const terms = typed.map((word) => term(resolve(word, vocabulary)));
	const phrase = typed.map((word) => singular(word)).join(' ');

	const results: { score: number; hits: SearchHit[] }[] = [];
	for (const { page, lowerTitle, sections } of pages) {
		const inTitle = terms.map((each) => quality(lowerTitle, each));
		let score = inTitle.reduce<number>((sum, value) => sum + titleWeight[value], 0);
		const titleWords = wordsOf(lowerTitle)
			.map((word) => singular(word))
			.join(' ');
		if (titleWords === phrase) score += 3_000;
		else if (titleWords.startsWith(phrase)) score += 500;

		const found: { at: number; score: number; hit: SearchHit }[] = [];
		for (const [at, section] of sections.entries()) {
			const inHeading = terms.map((each) => quality(section.lowerHeading, each));
			const inText = terms.map((each) => quality(section.lowerText, each));
			// Every word has to be on the page, and at least one of them in this section.
			if (terms.some((_, word) => !inTitle[word] && !inHeading[word] && !inText[word])) continue;
			if (!inHeading.some(Boolean) && !inText.some(Boolean)) continue;
			const sectionScore = terms.reduce(
				(sum, _, word) => sum + headingWeight[inHeading[word]] + textWeight[inText[word]],
				0,
			);
			const url = section.id ? `${page.url}#${section.id}` : page.url;
			const byHeading = section.heading !== '' && inHeading.some(Boolean);
			found.push({
				at,
				score: sectionScore,
				hit: byHeading
					? { id: `${url}~heading`, url, type: 'heading', content: section.heading }
					: {
							id: `${url}~text`,
							url,
							type: 'text',
							content: snippet(section.text, section.lowerText, terms),
							breadcrumbs: section.heading ? [section.heading] : undefined,
						},
			});
		}

		const titleMatches = inTitle.every(Boolean);
		if (!titleMatches && found.length === 0) continue;
		const best = found.toSorted((a, b) => b.score - a.score).slice(0, hitsPerPage);
		score += (best[0]?.score ?? 0) + Math.min(20, best.slice(1).reduce((sum, hit) => sum + hit.score, 0) / 5);
		results.push({
			score,
			hits: [
				{
					id: page.url,
					url: page.url,
					type: 'page',
					content: page.title,
					breadcrumbs: page.group ? [page.group] : undefined,
				},
				// In the order the reader meets them on the page.
				...best.toSorted((a, b) => a.at - b.at).map((entry) => entry.hit),
			],
		});
	}

	return results
		.toSorted((a, b) => b.score - a.score)
		.slice(0, pageLimit)
		.flatMap((result) => result.hits);
}

let loading: Promise<SearchIndex> | undefined;

async function fetchIndex(): Promise<SearchIndex> {
	try {
		const response = await fetch('/api/search.json');
		if (!response.ok) throw new Error(`the search index failed to load: ${response.status}`);
		const index: SearchIndex = await response.json();
		return index;
	} catch (error) {
		// A failed load is tried again the next time it is asked for.
		loading = undefined;
		throw error;
	}
}

/** The index, fetched once per visit. */
export async function loadSearchIndex(): Promise<SearchIndex> {
	loading ??= fetchIndex();
	return loading;
}
