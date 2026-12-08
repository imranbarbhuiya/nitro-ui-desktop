import project from 'virtual:project-data';

/**
 * What `create` does, step by step, as the CLI runs it. The `#` lines describe each step; the closing message is the
 * one the CLI prints. Keep both in step with `packages/nitro-ui-macos/src/create.ts`.
 */
const lines: { text: string; kind?: 'input' | 'note' | 'out' }[] = [
	{ text: 'bunx nitro-ui-macos create MyApp', kind: 'input' },
	{ text: `# runs create-nitro-ui@${project.nitroUiVersion} MyApp --no-install`, kind: 'note' },
	{ text: '# adds nitro-ui-macos to the app’s dependencies', kind: 'note' },
	{ text: '# adds the macos/ target, like nitro-ui-macos init', kind: 'note' },
	{ text: '# runs bun install, then prepares the native sources', kind: 'note' },
	{ text: '' },
	{ text: 'Created MyApp with macOS support.', kind: 'out' },
	{ text: '' },
	{ text: '  cd MyApp', kind: 'out' },
	{ text: '  bun run macos:start   # start the dev server', kind: 'out' },
	{ text: '  bun run macos         # build and launch the macOS app', kind: 'out' },
];

export function CreateWalkthrough() {
	return (
		<details className="walk">
			<summary>What create does</summary>
			<pre>
				{lines.map((line, index) => (
					<span className={`ln ${line.kind ?? ''}`} key={index} style={{ '--i': index }}>
						{line.kind === 'input' ? <span className="prompt">$ </span> : null}
						{line.text}
						{'\n'}
					</span>
				))}
			</pre>
		</details>
	);
}
