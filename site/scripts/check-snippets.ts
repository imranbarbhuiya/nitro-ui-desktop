/**
 * Type-checks the landing page's desktop API examples (`apiGroups` in `src/components/landing/data.ts`) the way the
 * docs' code samples are checked: against `packages/nitro-ui-desktop`, with the root workspace installed. Examples of `nitro-ui-widgets` are checked
 * from the macOS example, which installs it. Each example
 * becomes a module that imports what its panel shows and declares the app's own functions it calls. Exits non-zero
 * when one doesn't compile.
 */
import path from 'node:path';

import ts from 'typescript';

import { apiGroups } from '../src/components/landing/data.ts';
import { repoRoot } from '../vite/remark-guides.ts';

const packageDir = path.join(repoRoot, 'packages/nitro-ui-desktop');
const widgetsDir = path.join(repoRoot, 'apps/macos-example');

/** The app's own names the examples use without defining them. Add one here when a new example needs it. */
const appNames = `
import type { ReactNode } from 'react'
import type { ViewRef } from 'nitro-ui-renderer'
declare function InspectorWindow(props: { win: unknown }): ReactNode
declare function save(): void
declare function sync(): void
declare function openAll(paths: string[]): void
declare function showQuickEntry(): void
declare function importFiles(paths: string[]): void
declare function setQuery(text: string): void
declare const toolbarItems: ToolbarItemConfig[]
declare const ref: { current: ViewRef | null }
declare const path: string
declare const oldPath: string
`;

const options: ts.CompilerOptions = {
	target: ts.ScriptTarget.ES2022,
	lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
	module: ts.ModuleKind.Preserve,
	moduleResolution: ts.ModuleResolutionKind.Bundler,
	jsx: ts.JsxEmit.ReactJSX,
	strict: true,
	skipLibCheck: true,
	noEmit: true,
	types: [],
};

const examples = apiGroups.flatMap((group) => group.items);
const files = new Map<string, { name: string; source: string; firstLine: number }>();
for (const [index, example] of examples.entries()) {
	// The panel shows the nitro-ui-desktop import; `useMemo` and `ToolbarItemConfig` are for the examples and `appNames`.
	const header = [
		"import { useMemo } from 'react'",
		`import { ${example.imports} } from '${example.from ?? 'nitro-ui-desktop'}'`,
		"import type { ToolbarItemConfig } from 'nitro-ui-desktop'",
		appNames,
		'export async function example() {',
	].join('\n');
	files.set(path.join(example.from ? widgetsDir : packageDir, `landing-example-${index}.tsx`), {
		name: example.name,
		source: `${header}\n${example.code}\n}\n`,
		firstLine: header.split('\n').length,
	});
}

const host = ts.createCompilerHost(options);
const { getSourceFile } = host;
host.getSourceFile = (fileName, languageVersion, ...rest) => {
	const file = files.get(fileName);
	return file
		? ts.createSourceFile(fileName, file.source, languageVersion, true, ts.ScriptKind.TSX)
		: getSourceFile.call(host, fileName, languageVersion, ...rest);
};
host.fileExists = (fileName) => files.has(fileName) || ts.sys.fileExists(fileName);
host.readFile = (fileName) => files.get(fileName)?.source ?? ts.sys.readFile(fileName);

const program = ts.createProgram([...files.keys()], options, host);
const errors = ts
	.getPreEmitDiagnostics(program)
	.filter((diagnostic) => diagnostic.file === undefined || files.has(diagnostic.file.fileName))
	.map((diagnostic) => {
		const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
		const { file, start } = diagnostic;
		const example = file && files.get(file.fileName);
		if (!example || start === undefined) return message;
		const { line } = file.getLineAndCharacterOfPosition(start);
		const where = line >= example.firstLine ? `line ${line - example.firstLine + 1}` : 'its imports';
		return `the "${example.name}" example, ${where}: ${message}`;
	});

for (const error of errors) console.error(`error: ${error}`);
if (errors.length > 0) {
	console.error(`\n${errors.length} ${errors.length === 1 ? 'error' : 'errors'} in the landing examples.`);
	process.exit(1);
}
console.log(`Checked ${examples.length} landing examples.`);
