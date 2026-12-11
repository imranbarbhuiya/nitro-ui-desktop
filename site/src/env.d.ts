declare module 'virtual:last-modified' {
	/** When each docs page's source file last changed (`YYYY-MM-DD`), by its path from the repository root. */
	const dates: Partial<Record<string, string>>;
	export default dates;
}

declare module 'virtual:project-data' {
	const data: {
		/** The released version of `nitro-ui-macos` and `nitro-ui-desktop`. */
		version: string;
		/** The NitroUI version that `nitro-ui-macos` supports. */
		nitroUiVersion: string;
		/** The default (and lowest) macOS deployment target. */
		minimumMacOS: string;
		bench: import('../vite/project-data.ts').Bench;
	};
	export default data;
}
