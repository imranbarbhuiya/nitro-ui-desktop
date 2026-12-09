/**
 * What the landing page says: each part of the Skylog example, the native view it becomes on each platform, and the
 * desktop API examples. Component and API names are the real ones from `nitro-ui-renderer`, `nitro-ui-navigation`
 * and `nitro-ui-desktop`; Skylog's own components are listed in `own` so the page can say so.
 */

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

/** The hue of each layer, shared by its plane, tag, leader line and card. */
export const hues: Record<LayerKey, string> = {
	window: 'var(--l-window)',
	shell: 'var(--l-shell)',
	sidebar: 'var(--l-sidebar)',
	scroll: 'var(--l-scroll)',
	title: 'var(--l-scroll)',
	list: 'var(--l-scroll)',
	toolbar: 'var(--l-toolbar)',
	seg: 'var(--l-control)',
	switch: 'var(--l-control)',
	button: 'var(--l-control)',
};

interface Becomes {
	text: string;
	kind?: 'class' | 'fallback' | 'none';
}

export interface Layer {
	key: LayerKey;
	/** The component, as written in JSX (`<SourceList>`), or a plain name for your own components and the window. */
	name: string;
	/** `true` when `name` isn't a library component. */
	plain?: boolean;
	/** Where it comes from. Text in backticks renders as code. */
	from: string;
	code: string;
	/** The example app's own components that appear in `code`. */
	own?: string[];
	mac: Becomes;
	ios: Becomes;
	/** Text in backticks renders as code. */
	note: string;
	href: string;
}

export const layers: Layer[] = [
	{
		key: 'window',
		name: 'App window',
		plain: true,
		from: 'registered with `registerApp`',
		code: "import { registerApp } from 'nitro-ui-renderer'\nimport { App } from './App'\n\nregisterApp(App)",
		mac: { text: 'NSWindow' },
		ios: { text: 'UIWindow' },
		note: 'Open more windows with `createDesktopWindow`. Each one gets its own React root on the same JS runtime.',
		href: '/docs/desktop-apis/windows',
	},
	{
		key: 'shell',
		name: 'AdaptiveShell',
		plain: true,
		from: 'your component, built on `nitro-ui-navigation`',
		code: "import { Platform } from 'nitro-ui-macos'\n\nreturn Platform.OS === 'macos'\n  ? <Split.Navigator>{panes}</Split.Navigator>\n  : <Tab.Navigator>{tabs}</Tab.Navigator>",
		mac: { text: 'NSSplitViewController' },
		ios: { text: 'UITabBarController' },
		note: 'One branch picks the shell: a split view with a sidebar on the Mac, a tab bar on the phone.',
		href: '/docs/macos-only-code',
	},
	{
		key: 'sidebar',
		name: '<SourceList>',
		from: 'from `nitro-ui-desktop`',
		code: '<SourceList\n  items={targets}\n  selectedId={selectedId}\n  onSelect={setSelectedId}\n/>',
		mac: { text: 'NSOutlineView' },
		ios: { text: 'Not rendered', kind: 'none' },
		note: 'A source list with sections, badges and SF Symbols. On iOS the tab bar takes its place.',
		href: '/docs/controls/source-list',
	},
	{
		key: 'toolbar',
		name: '<WindowToolbar>',
		from: 'from `nitro-ui-desktop`',
		code: '<WindowToolbar\n  title={target.name}\n  subtitle="Skylog"\n  items={toolbarItems}\n/>',
		mac: { text: 'NSToolbar' },
		ios: { text: 'Not rendered', kind: 'none' },
		note: 'Mount it anywhere in the window’s tree. It takes no space and attaches to the window it is in.',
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
		note: 'Pick a target in the sidebar or the list. Both apps read the same state.',
		href: '/docs/getting-started',
	},
	{
		key: 'list',
		name: '<List>',
		from: 'from `nitro-ui-renderer`',
		code: '<List\n  dataSource={tonight}\n  renderers={rows}\n  layout={{ flex: 1 }}\n/>',
		mac: { text: 'NSScrollView' },
		ios: { text: 'UICollectionView' },
		note: 'Native cell reuse on both platforms, so long lists stay fast.',
		href: '/docs/getting-started',
	},
	{
		key: 'seg',
		name: '<SegmentedControl>',
		from: 'from `nitro-ui-desktop`, with a fallback',
		code: '{isDesktopSupported() ? (\n  <SegmentedControl segments={views}\n    selectedIndex={view} onSelect={setView} />\n) : (\n  <Pills value={view} onChange={setView} />\n)}',
		own: ['Pills'],
		mac: { text: 'NSSegmentedControl' },
		ios: { text: 'Pills, made of View', kind: 'fallback' },
		note: 'Desktop controls only render on the desktop. Here iOS gets pills built from plain `View`s.',
		href: '/docs/controls/segmented-control',
	},
	{
		key: 'switch',
		name: '<Switch>',
		from: 'from `nitro-ui-desktop`, guarded',
		code: '{isDesktopSupported() ? (\n  <Switch value={tracking}\n    onValueChange={setTracking} />\n) : null}',
		mac: { text: 'NSSwitch' },
		ios: { text: 'Not rendered', kind: 'none' },
		note: 'Without the guard, the app fails on iOS when NitroUI creates the native view, which only exists on the Mac.',
		href: '/docs/macos-only-code',
	},
	{
		key: 'button',
		name: 'ActionButton',
		plain: true,
		from: 'your component',
		code: 'return isDesktopSupported()\n  ? <Button title={label} onPress={onPress} />\n  : <Capsule title={label} onPress={onPress} />',
		own: ['Capsule'],
		mac: { text: 'NSButton' },
		ios: { text: 'View with a tap gesture', kind: 'fallback' },
		note: 'The same component picks the native button on the Mac and a styled view on iOS.',
		href: '/docs/controls/button',
	},
];

export const layersByKey = Object.fromEntries(layers.map((layer) => [layer.key, layer])) as Record<LayerKey, Layer>;

/** Where each tag sits relative to the point it labels. `off` lengthens the leader line. */
export const tags: { key: LayerKey; dir: 'left' | 'up' | 'down'; off?: number }[] = [
	{ key: 'window', dir: 'left' },
	{ key: 'shell', dir: 'left' },
	{ key: 'sidebar', dir: 'left' },
	{ key: 'scroll', dir: 'left' },
	{ key: 'toolbar', dir: 'up' },
	{ key: 'seg', dir: 'up' },
	{ key: 'switch', dir: 'down' },
	{ key: 'button', dir: 'up', off: 64 },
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
				what: 'The menu bar, context menus and the Dock menu. A standard Edit menu is added unless you build your own.',
				imports: 'DesktopMenu',
				href: '/docs/desktop-apis/menus',
				code: "DesktopMenu.setApplicationMenu([\n  // The first menu is the app menu.\n  { label: 'Skylog', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'quit' }] },\n  {\n    label: 'File',\n    submenu: [\n      { id: 'file-save', label: 'Save', shortcut: 'CmdOrCtrl+S', onClick: save },\n    ],\n  },\n])",
			},
			{
				name: 'Toolbars and sidebars',
				what: 'A unified window toolbar and a source list sidebar, as React components.',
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
				name: 'Menu bar item',
				what: 'An icon or title in the menu bar, with its own menu and click handler.',
				imports: 'DesktopTray',
				href: '/docs/desktop-apis/tray',
				code: "const tray = new DesktopTray({\n  title: 'Sync',\n  symbolName: 'arrow.triangle.2.circlepath',\n  isTemplate: true,\n})\n\ntray.setMenu([{ label: 'Sync Now', onClick: sync }])",
			},
			{
				name: 'Notifications',
				what: 'Local notifications with permission checks, actions and click events.',
				imports: 'DesktopNotifications',
				href: '/docs/desktop-apis/notifications',
				code: "let status = await DesktopNotifications.getPermissionStatus()\nif (status === 'notDetermined') {\n  status = await DesktopNotifications.requestPermission()\n}\nif (status === 'authorized' || status === 'provisional') {\n  await DesktopNotifications.show({ title: 'Export complete', body: 'Saved to Downloads.' })\n}",
			},
			{
				name: 'Dock and app',
				what: 'Dock badge and bounce, launch at login, single instance, and files opened with the app or dropped on its Dock icon.',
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
				what: 'Open, save and message panels, standalone or as a sheet on a window.',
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
				what: 'Open URLs and files, reveal them in Finder, or move them to the Trash.',
				imports: 'DesktopShell',
				href: '/docs/desktop-apis/shell',
				code: "await DesktopShell.openUrl('https://example.com')\nDesktopShell.revealInFileManager(path)\nawait DesktopShell.moveToTrash(oldPath)",
			},
		],
	},
];
