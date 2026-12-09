declare module 'virtual:last-modified' {
	/** When each docs page's source file last changed (`YYYY-MM-DD`), by its path from the repository root. */
	const dates: Partial<Record<string, string>>;
	export default dates;
}

declare module 'virtual:project-data' {
	const data: {
		/** The NitroUI version that `nitro-ui-macos` supports. */
		nitroUiVersion: string;
		/** The default (and lowest) macOS deployment target. */
		minimumMacOS: string;
		bench: {
			chart?: string;
			thumbs?: { src: string; width: number }[];
			hardware?: string;
			date?: string;
			version?: string;
			width?: number;
			height?: number;
		};
	};
	export default data;
}
