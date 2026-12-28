/**
 * What the landing page says: each part of the Skylog example, the native view it becomes on each platform, and the
 * desktop API examples. Component and API names are the real ones from `nitro-ui-renderer`, `nitro-ui-navigation`
 * and `nitro-ui-desktop`; Skylog's own components are listed in `own` so the page can say so.
 */

import type { Device } from '@/lib/devices';

export type LayerKey =
	| 'window'
	| 'shell'
	| 'sidebar'
	| 'toolbar'
	| 'scroll'
	| 'title'
	| 'list'
	| 'seg'
	| 'switch'
	| 'button';

export interface Becomes {
	text: string;
	/** `fallback`: built from other views. `none`: the app doesn't render it there. */
	kind?: 'fallback' | 'none';
}

export interface Layer {
	key: LayerKey;
	/** The component, as written in JSX (`<SourceList>`), or a plain name for your own components and the window. */
	name: string;
	/** Where it comes from. Text in backticks renders as code. */
	from: string;
	code: string;
	/** The example app's own components that appear in `code`. */
	own?: string[];
	mac: Becomes;
	ios: Becomes;
	android: Becomes;
	/** What `packages/nitro-ui-windows` renders on Windows. */
	win: Becomes;
	/** Text in backticks renders as code. */
	note: string;
	href: string;
}

export const layers: Layer[] = [
	{
		key: 'window',
		name: 'App window',
		from: 'registered with `registerApp`',
		code: "import { registerApp } from 'nitro-ui-renderer'\nimport { App } from './App'\n\nregisterApp(App)",
		mac: { text: 'NSWindow' },
		ios: { text: 'UIWindow' },
		android: { text: 'Activity window' },
		win: { text: 'WinUI 3 window' },
		note: 'When `isDesktopSupported()` returns true, `createDesktopWindow` opens another React root on the same JS runtime.',
		href: '/docs/desktop-apis/windows',
	},
	{
		key: 'shell',
		name: 'AdaptiveShell',
		from: 'your component, built on `nitro-ui-navigation`',
		code: "import { isMacOS } from 'nitro-ui-desktop'\n\nreturn isMacOS()\n  ? <Split.Navigator>{panes}</Split.Navigator>\n  : <Tab.Navigator>{tabs}</Tab.Navigator>",
		mac: { text: 'NSSplitViewController' },
		ios: { text: 'UITabBarController' },
		android: { text: 'BottomNavigationView' },
		win: { text: 'SelectorBar' },
		note: 'Skylog uses a sidebar on macOS and tabs on Windows, iOS and Android.',
		href: '/docs/macos-only-code',
	},
	{
		key: 'sidebar',
		name: '<SourceList>',
		from: 'from `nitro-ui-desktop`',
		code: '<SourceList\n  items={targets}\n  selectedId={selectedId}\n  onSelect={setSelectedId}\n/>',
		mac: { text: 'NSOutlineView' },
		ios: { text: 'Not rendered', kind: 'none' },
		android: { text: 'Not rendered', kind: 'none' },
		win: { text: 'Not rendered', kind: 'none' },
		note: 'A source list with sections, badges and SF Symbols. On Windows and mobile, Skylog uses tabs.',
		href: '/docs/controls/source-list',
	},
	{
		key: 'toolbar',
		name: '<WindowToolbar>',
		from: 'from `nitro-ui-desktop`',
		code: '<WindowToolbar\n  title={target.name}\n  subtitle="Skylog"\n  items={toolbarItems}\n/>',
		mac: { text: 'NSToolbar' },
		ios: { text: 'Not rendered', kind: 'none' },
		android: { text: 'Not rendered', kind: 'none' },
		win: { text: 'Not rendered', kind: 'none' },
		note: 'On macOS, the toolbar attaches to its window without taking up space in the layout.',
		href: '/docs/controls/window-toolbar',
	},
	{
		key: 'scroll',
		name: '<ScrollView>',
		from: 'from `nitro-ui-renderer`',
		code: '<ScrollView layout={{ flex: 1 }}>\n  <TargetHeader target={target} />\n  <SkyView view={view} />\n  <TonightList />\n</ScrollView>',
		own: ['TargetHeader', 'SkyView', 'TonightList'],
		mac: { text: 'NSScrollView' },
		ios: { text: 'UIScrollView' },
		android: { text: 'NitroScrollView' },
		win: { text: 'ScrollViewer' },
		note: 'Shared NitroUI components map to the native view of each platform.',
		href: '/docs/getting-started',
	},
	{
		key: 'title',
		name: '<Text>',
		from: 'from `nitro-ui-renderer`',
		code: '<Text fontSize={19} fontWeight="bold">\n  {target.name}\n</Text>',
		mac: { text: 'NSView, drawn with Core Text', kind: 'fallback' },
		ios: { text: 'UILabel' },
		android: { text: 'TextView' },
		win: { text: 'TextBlock' },
		note: 'Pick a target in the sidebar or the list. Every target reads the same state.',
		href: '/docs/getting-started',
	},
	{
		key: 'list',
		name: '<List>',
		from: 'from `nitro-ui-renderer`',
		code: '<List\n  dataSource={tonight}\n  renderers={rows}\n  layout={{ flex: 1 }}\n/>',
		mac: { text: 'NSScrollView' },
		ios: { text: 'UICollectionView' },
		android: { text: 'RecyclerView' },
		win: { text: 'ScrollViewer + Canvas' },
		note: 'Each platform reuses cells as you scroll through the list.',
		href: '/docs/getting-started',
	},
	{
		key: 'seg',
		name: '<SegmentedControl>',
		from: 'from `nitro-ui-desktop`, with a fallback',
		code: '{isMacOS() ? (\n  <SegmentedControl segments={views}\n    selectedIndex={view} onSelect={setView} />\n) : (\n  <Pills segments={views} selectedIndex={view} onSelect={setView} />\n)}',
		own: ['Pills'],
		mac: { text: 'NSSegmentedControl' },
		ios: { text: 'Pills, made of View', kind: 'fallback' },
		android: { text: 'Pills, made of View', kind: 'fallback' },
		win: { text: 'Pills, made of View', kind: 'fallback' },
		note: 'On Windows and mobile, Skylog builds pills from plain `View`s.',
		href: '/docs/controls/segmented-control',
	},
	{
		key: 'switch',
		name: '<Switch>',
		from: 'from `nitro-ui-desktop`, guarded',
		code: '{isMacOS() ? (\n  <Switch value={tracking}\n    onValueChange={setTracking} />\n) : null}',
		mac: { text: 'NSSwitch' },
		ios: { text: 'Not rendered', kind: 'none' },
		android: { text: 'Not rendered', kind: 'none' },
		win: { text: 'Not rendered', kind: 'none' },
		note: 'Skylog only renders the switch on macOS.',
		href: '/docs/macos-only-code',
	},
	{
		key: 'button',
		name: 'ActionButton',
		from: 'your component',
		code: 'return isMacOS()\n  ? <Button title={label} onPress={onPress} />\n  : <Capsule title={label} onPress={onPress} />',
		own: ['Capsule'],
		mac: { text: 'NSButton' },
		ios: { text: 'View with a tap gesture', kind: 'fallback' },
		android: { text: 'View with a tap gesture', kind: 'fallback' },
		win: { text: 'View with a tap gesture', kind: 'fallback' },
		note: 'The same component picks the native button on the Mac and a styled view on Windows and mobile.',
		href: '/docs/controls/button',
	},
];

export const layersByKey = Object.fromEntries(layers.map((layer) => [layer.key, layer])) as Record<LayerKey, Layer>;

export const platforms: { key: Device; name: string }[] = [
	{ key: 'mac', name: 'macOS' },
	{ key: 'ios', name: 'iOS' },
	{ key: 'android', name: 'Android' },
	{ key: 'win', name: 'Windows' },
];

export type TargetKey = 'moon' | 'jupiter' | 'm42' | 'm31' | 'm45';

export const targets: Record<TargetKey, { name: string; detail: string }> = {
	moon: { name: 'Moon', detail: '92% lit, up all night' },
	jupiter: { name: 'Jupiter', detail: 'Rises 16:20, best at 23:10' },
	m42: { name: 'Orion Nebula', detail: 'Rises 19:42, best at 00:58' },
	m31: { name: 'Andromeda', detail: 'Best at 20:15, altitude 70°' },
	m45: { name: 'Pleiades', detail: 'Rises 15:50, best at 22:40' },
};

export const views = ['Chart', 'Photos', 'Notes'] as const;

export interface ApiExample {
	name: string;
	what: string;
	imports: string;
	/** The package it comes from, when that isn't `nitro-ui-desktop`. */
	from?: 'nitro-ui-widgets';
	href: string;
	code: string;
}

export const apiGroups: { group: string; items: ApiExample[] }[] = [
	{
		group: 'Windows and menus',
		items: [
			{
				name: 'Windows',
				what: 'More windows, each with its own React root on the same JS runtime.',
				imports: 'createDesktopWindow',
				href: '/docs/desktop-apis/windows',
				code: "const win = createDesktopWindow(\n  { title: 'Inspector', width: 420, height: 300 },\n  (desktopWin) => <InspectorWindow win={desktopWin} />,\n)\n\nwin.onClose(() => console.log('closed'))",
			},
			{
				name: 'Menus',
				what: 'Application menus and context menus. On macOS you can also customize the Dock menu.',
				imports: 'DesktopMenu',
				href: '/docs/desktop-apis/menus',
				code: "DesktopMenu.setApplicationMenu([\n  { label: 'Skylog', submenu: [{ role: 'quit' }] },\n  {\n    label: 'File',\n    submenu: [\n      { id: 'file-save', label: 'Save', shortcut: 'CmdOrCtrl+S', onClick: save },\n    ],\n  },\n])",
			},
			{
				name: 'Toolbars and sidebars',
				what: 'A unified window toolbar and a source list sidebar, both AppKit controls for macOS.',
				imports: 'WindowToolbar, SourceList',
				href: '/docs/controls/window-toolbar',
				code: '<WindowToolbar\n  title="Inbox"\n  toolbarStyle="unified"\n  items={toolbarItems}\n  onSearchChange={(_id, text) => setQuery(text)}\n/>',
			},
		],
	},
	{
		group: 'System',
		items: [
			{
				name: 'Tray icon',
				what: 'An icon with its own menu and click handler. On macOS, it sits in the menu bar.',
				imports: 'DesktopTray, isMacOS',
				href: '/docs/desktop-apis/tray',
				code: "const tray = new DesktopTray(isMacOS() ? {\n  title: 'Sync',\n  symbolName: 'arrow.triangle.2.circlepath',\n  isTemplate: true,\n} : { tooltip: 'Sync' })\n\ntray.setMenu([{ label: 'Sync Now', onClick: sync }])",
			},
			{
				name: 'Notifications',
				what: 'Local notifications with permission checks, actions and click events.',
				imports: 'DesktopNotifications',
				href: '/docs/desktop-apis/notifications',
				code: "let status = await DesktopNotifications.getPermissionStatus()\nif (status === 'notDetermined') {\n  status = await DesktopNotifications.requestPermission()\n}\nif (status === 'authorized' || status === 'provisional') {\n  await DesktopNotifications.show({ title: 'Export complete', body: 'Saved to Downloads.' })\n}",
			},
			{
				name: 'Widgets',
				what: 'Widgets on the Mac desktop and the Windows Widgets Board, from the same files as on iOS.',
				imports: 'Widgets',
				from: 'nitro-ui-widgets',
				href: '/docs/widgets',
				code: "Widgets.setData('focus', {\n  streak: 13,\n  endsAt: Date.now() + 25 * 60_000,\n})\n\nconst placed = await Widgets.getPlacedWidgets()",
			},
			{
				name: 'App and system',
				what: 'App badges, launch at login, single instance and files opened with the app.',
				imports: 'DesktopApp',
				href: '/docs/desktop-apis/app',
				code: "DesktopApp.setDockBadge('3')\nDesktopApp.setLaunchAtLogin(true)\n\nconst sub = DesktopApp.onOpenFiles((paths) => openAll(paths))",
			},
			{
				name: 'Global shortcuts',
				what: 'Shortcuts that work while another app is in front, without Accessibility permission.',
				imports: 'DesktopShortcuts',
				href: '/docs/desktop-apis/shortcuts',
				code: "const id = DesktopShortcuts.register('CmdOrCtrl+Shift+K', () => {\n  showQuickEntry()\n})\n\nDesktopShortcuts.unregister(id)",
			},
		],
	},
	{
		group: 'Files and data',
		items: [
			{
				name: 'Dialogs',
				what: 'Native file pickers, save dialogs and message boxes.',
				imports: 'DesktopDialog',
				href: '/docs/desktop-apis/dialogs',
				code: "const result = await DesktopDialog.showOpenDialog({\n  canChooseFiles: true,\n  allowsMultipleSelection: true,\n  filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],\n})\nif (!result.canceled) openAll(result.paths)",
			},
			{
				name: 'Clipboard',
				what: 'Text, HTML, files and images.',
				imports: 'getDesktopClipboard',
				href: '/docs/desktop-apis/clipboard',
				code: "const clipboard = getDesktopClipboard()\n\nclipboard.setHtml('<b>hello</b>', 'hello')\nconst files = clipboard.getFiles()",
			},
			{
				name: 'Drag and drop',
				what: 'Drops, hover, cursors, tooltips and key events on any view.',
				imports: 'useDesktopInteraction, type DesktopInteractionOptions',
				href: '/docs/desktop-apis/interactions',
				code: "const options = useMemo<DesktopInteractionOptions>(() => ({\n  acceptsDrop: true,\n  cursor: 'pointer',\n  onDrop: (event) => importFiles(event.files),\n}), [])\n\nuseDesktopInteraction(ref, options)",
			},
			{
				name: 'Shell',
				what: 'Open URLs and files, reveal files in the file manager or move them to the trash.',
				imports: 'DesktopShell',
				href: '/docs/desktop-apis/shell',
				code: "await DesktopShell.openUrl('https://example.com')\nDesktopShell.revealInFileManager(path)\nawait DesktopShell.moveToTrash(oldPath)",
			},
		],
	},
];
