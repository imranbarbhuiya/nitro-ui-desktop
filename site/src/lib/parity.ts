import { toString } from 'mdast-util-to-string';

import { parseMarkdown } from './markdown-meta.ts';

import type { Table } from 'mdast';

export const parityStatuses = ['works', 'Mac equivalent', 'no-op by design', 'missing'] as const;
export type ParityStatus = (typeof parityStatuses)[number];

/** The class that colours a status, on the map and in the tables. */
export const parityStatusClass: Record<ParityStatus, string> = {
	works: 'is-works',
	'Mac equivalent': 'is-equivalent',
	'no-op by design': 'is-noop',
	missing: 'is-missing',
};

export interface ParityRow {
	/** The `##` section the row is in, a NitroUI package. */
	package: string;
	/** The spec, or the component for packages without specs. */
	spec: string;
	/** The spec member, or `undefined` for a component row. */
	member?: string;
	status: ParityStatus;
	notes: string;
}

function isStatus(value: string): value is ParityStatus {
	return (parityStatuses as readonly string[]).includes(value);
}

function rowsOf(table: Table, packageName: string, file: string): ParityRow[] {
	if (table.children.length === 0) return [];
	const [header, ...body] = table.children;
	const columns = header.children.map((cell) => toString(cell).trim());
	const column = (name: string) => columns.indexOf(name);
	const spec = column('Spec') === -1 ? column('Component') : column('Spec');
	const member = column('Member');
	const status = column('Status');
	const notes = column('Notes');
	if (spec === -1 || status === -1) {
		throw new Error(`${file}: a table under "${packageName}" has no Spec or Status column`);
	}

	return body.map((row) => {
		const cell = (index: number) =>
			index === -1 ? '' : toString(row.children[index] ?? { type: 'text', value: '' }).trim();
		const value = cell(status);
		if (!isStatus(value)) throw new Error(`${file}: unknown status "${value}" under "${packageName}"`);
		return {
			package: packageName,
			spec: cell(spec),
			member: member === -1 ? undefined : cell(member),
			status: value,
			notes: cell(notes),
		};
	});
}

/** Every row of every table in the parity document, with the package section it's in. */
export function parseParity(markdown: string, file: string): ParityRow[] {
	const rows: ParityRow[] = [];
	let packageName: string | undefined;
	for (const node of parseMarkdown(markdown).children) {
		if (node.type === 'heading' && node.depth === 2) packageName = toString(node).trim();
		else if (node.type === 'table' && packageName) rows.push(...rowsOf(node, packageName, file));
	}
	return rows;
}
