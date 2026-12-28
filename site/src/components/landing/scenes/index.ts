import { lazy } from 'react';

import type { SceneProps } from './kit';
import type { ComponentType } from 'react';

interface SceneEntry {
	readonly Scene: ComponentType<SceneProps>;
	/** The Run button's label: what pressing it does. */
	readonly run: string;
	/** Shown in the log until something happens. Written with ⌘; off a Mac it reads Ctrl. */
	readonly hint: string;
}

/**
 * Each Desktop APIs entry's scene, keyed by its guide's path. Every scene is its own chunk, fetched when its entry
 * is first shown, so the page doesn't load twelve drawn desktops to show one.
 */
export const scenes: Partial<Record<string, SceneEntry>> = {
	'/docs/desktop-apis/windows': {
		Scene: lazy(() => import('./windows')),
		run: 'Open a window',
		hint: 'Drag a window by its title bar. Click one to bring it forward.',
	},
	'/docs/desktop-apis/menus': {
		Scene: lazy(() => import('./menus')),
		run: 'Set the menu',
		hint: 'Set the menu, then open File or press ⌘S. Right-click the window for a context menu.',
	},
	'/docs/controls/window-toolbar': {
		Scene: lazy(() => import('./toolbars')),
		run: 'Search for Orion',
		hint: 'Pick a list in the sidebar, type in the search field, or hide the sidebar.',
	},
	'/docs/desktop-apis/tray': {
		Scene: lazy(() => import('./tray')),
		run: 'Add the menu bar item',
		hint: 'Add the menu bar item, then click Sync in the menu bar.',
	},
	'/docs/desktop-apis/notifications': {
		Scene: lazy(() => import('./notifications')),
		run: 'Send a notification',
		hint: 'The first notification asks for permission. Click a banner to open it, or hover it to close it.',
	},
	'/docs/widgets': {
		Scene: lazy(() => import('./widgets')),
		run: 'Start a session',
		hint: 'Start a session in the app, and both widgets count down.',
	},
	'/docs/desktop-apis/app': {
		Scene: lazy(() => import('./dock')),
		run: 'Set the badge',
		hint: 'Drag orion.md onto Skylog in the Dock (its Info.plist declares Markdown files). Right-click Skylog for its Dock menu.',
	},
	'/docs/desktop-apis/shortcuts': {
		Scene: lazy(() => import('./shortcuts')),
		run: 'Register the shortcut',
		hint: 'Register the shortcut, then press ⌘⇧K while Notes is in front, or click the keys.',
	},
	'/docs/desktop-apis/dialogs': {
		Scene: lazy(() => import('./dialogs')),
		run: 'Show the open panel',
		hint: 'Choose Open… in the window. ⌘- or Shift-click to pick several files.',
	},
	'/docs/desktop-apis/clipboard': {
		Scene: lazy(() => import('./clipboard')),
		run: 'Copy HTML, read files',
		hint: 'Copy the note or files in Finder, then look at the Clipboard window.',
	},
	'/docs/desktop-apis/interactions': {
		Scene: lazy(() => import('./drop')),
		run: 'Drop a file',
		hint: 'Drag a file onto Import. Files from your own Finder work too.',
	},
	'/docs/desktop-apis/shell': {
		Scene: lazy(() => import('./shell')),
		run: 'Run the code',
		hint: 'Open the link, show a file in Finder, or move one to the Trash.',
	},
};
