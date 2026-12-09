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
