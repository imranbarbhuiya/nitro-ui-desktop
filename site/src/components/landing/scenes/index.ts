import ClipboardScene from './clipboard';
import DialogsScene from './dialogs';
import DockScene from './dock';
import DropScene from './drop';
import MenusScene from './menus';
import NotificationsScene from './notifications';
import ShellScene from './shell';
import ShortcutsScene from './shortcuts';
import ToolbarsScene from './toolbars';
import TrayScene from './tray';
import WindowsScene from './windows';

import type { SceneProps } from './kit';
import type { ComponentType } from 'react';

interface SceneEntry {
	readonly Scene: ComponentType<SceneProps>;
	/** The Run button's label: what pressing it does. */
	readonly run: string;
	/** Shown in the log until something happens. Written with ⌘; off a Mac it reads Ctrl. */
	readonly hint: string;
}

/** Each Desktop APIs entry's scene, keyed by its guide's path. */
export const scenes: Partial<Record<string, SceneEntry>> = {
	'/docs/desktop-apis/windows': {
		Scene: WindowsScene,
		run: 'Open a window',
		hint: 'Drag a window by its title bar. Click one to bring it forward.',
	},
	'/docs/desktop-apis/menus': {
		Scene: MenusScene,
		run: 'Set the menu',
		hint: 'Set the menu, then open File or press ⌘S. Right-click the window for a context menu.',
	},
	'/docs/controls/window-toolbar': {
		Scene: ToolbarsScene,
		run: 'Search for Orion',
		hint: 'Pick a list in the sidebar, type in the search field, or hide the sidebar.',
	},
	'/docs/desktop-apis/tray': {
		Scene: TrayScene,
		run: 'Add the menu bar item',
		hint: 'Add the menu bar item, then click Sync in the menu bar.',
	},
	'/docs/desktop-apis/notifications': {
		Scene: NotificationsScene,
		run: 'Send a notification',
		hint: 'The first notification asks for permission. Click a banner to open it, or hover it to close it.',
	},
	'/docs/desktop-apis/app': {
		Scene: DockScene,
		run: 'Set the badge',
		hint: 'Drag orion.md onto Skylog in the Dock (its Info.plist declares Markdown files). Right-click Skylog for its Dock menu.',
	},
	'/docs/desktop-apis/shortcuts': {
		Scene: ShortcutsScene,
		run: 'Register the shortcut',
		hint: 'Register the shortcut, then press ⌘⇧K while Notes is in front, or click the keys.',
	},
	'/docs/desktop-apis/dialogs': {
		Scene: DialogsScene,
		run: 'Show the open panel',
		hint: 'Choose Open… in the window. ⌘- or Shift-click to pick several files.',
	},
	'/docs/desktop-apis/clipboard': {
		Scene: ClipboardScene,
		run: 'Copy HTML, read files',
		hint: 'Copy the note or files in Finder, then look at the Clipboard window.',
	},
	'/docs/desktop-apis/interactions': {
		Scene: DropScene,
		run: 'Drop a file',
		hint: 'Drag a file onto Import. Files from your own Finder work too.',
	},
	'/docs/desktop-apis/shell': {
		Scene: ShellScene,
		run: 'Run the code',
		hint: 'Open the link, show a file in Finder, or move one to the Trash.',
	},
};
