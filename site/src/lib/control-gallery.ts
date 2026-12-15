/** A row of the table in the controls overview, as the gallery shows it. */
export interface GalleryItem {
	/** The control's guide, like `/docs/controls/button`. */
	href: string;
	/** The component, like `Button`. */
	name: string;
	/** The AppKit class cell: text with its inline code marked. */
	appKit: { text: string; code?: boolean }[];
	use: string;
}
