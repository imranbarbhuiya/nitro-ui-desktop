/**
 * Parses every stylesheet in src/styles strictly. Tailwind's build only warns about invalid CSS and then drops it,
 * along with whatever the minifier couldn't recover around it, so an error here would otherwise ship as missing styles.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { transform } from 'lightningcss';

const dir = path.join(import.meta.dirname, '../src/styles');
let failed = false;

for (const name of (await readdir(dir, { recursive: true })).filter((file) => file.endsWith('.css'))) {
	const file = path.join(dir, name);
	try {
		transform({ filename: file, code: await readFile(file), minify: true });
	} catch (error) {
		const { message, loc } = error as Error & { loc?: { line: number; column: number } };
		console.error(`src/styles/${name}${loc ? `:${loc.line}:${loc.column}` : ''}: ${message}`);
		failed = true;
	}
}

if (failed) process.exit(1);
console.log('Stylesheets parse cleanly.');
