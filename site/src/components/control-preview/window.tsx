import { useCallback, useState } from 'react';

import { controlSizes, PreviewFrame, usePreview } from './frame';
import { cx, MacMenu, SfSymbol } from './mac';

import type { ControlSize } from './frame';
import type { ReactNode, SyntheticEvent } from 'react';

interface Row {
	id: string;
	parentId?: string;
	label: string;
	symbolName?: string;
	badge?: string;
	isSection?: boolean;
}

const rows: Row[] = [
	{ id: 'library', label: 'Library', isSection: true },
	{ id: 'inbox', parentId: 'library', label: 'Inbox', symbolName: 'tray', badge: '3' },
	{ id: 'starred', parentId: 'library', label: 'Starred', symbolName: 'star' },
	{ id: 'trash', parentId: 'library', label: 'Trash', symbolName: 'trash' },
	{ id: 'places', label: 'Places', isSection: true },
	{ id: 'trips', parentId: 'places', label: 'Trips', symbolName: 'map' },
	{ id: 'north-pond', parentId: 'trips', label: 'North Pond', symbolName: 'mappin' },
	{ id: 'ridge-trail', parentId: 'trips', label: 'Ridge Trail', symbolName: 'mappin' },
];

const contextMenu = [
	{ id: 'rename', label: 'Rename' },
	{ id: 'sep', label: '', isSeparator: true },
	{ id: 'delete', label: 'Delete' },
];

/** An object written as code, like `{ id: 'inbox', label: 'Inbox' }`. */
const objectCode = (object: object) =>
	`{ ${Object.entries(object)
		.map(([key, value]) => `${key}: ${typeof value === 'string' ? `'${value}'` : String(value)}`)
		.join(', ')} }`;

/** The code for `items` and `menu`, written the way an app passes them. */
const sourceListPreamble = [
	'const items: SourceListItem[] = [',
	...rows.map((row) => `  ${objectCode(row)},`),
	']',
	'',
	'// Right-click a row for its context menu.',
	'const menu: FlatMenuItem[] = [',
	...contextMenu.map(
		({ id, label, isSeparator }) =>
			`  ${objectCode(isSeparator ? { id, type: 'separator' } : { id, type: 'normal', label })},`,
	),
	']',
].join('\n');

/** The context menu is drawn inside its row, so its clicks and keys reach the row and the list too. */
const isFromMenu = (event: SyntheticEvent) => (event.target as Element).closest('.mac-menu') !== null;

export function SourceListPreview() {
	const state = usePreview<{
		selectedId: string;
		expandedIds: string[];
		disabled: boolean;
		size: ControlSize;
		tintColor: string | undefined;
	}>({
		selectedId: 'inbox',
		expandedIds: ['trips'],
		disabled: false,
		size: 'regular',
		tintColor: undefined,
	});
	const { props, set, emit } = state;
	const [menuFor, setMenuFor] = useState<string>();
	const closeMenu = useCallback(() => setMenuFor(undefined), []);

	const hasChildren = (id: string) => rows.some((row) => row.parentId === id);
	// Rows in display order: a row shows when every row above it in its chain is expanded or a section.
	const visible = rows.filter((row) => {
		let parent = rows.find((other) => other.id === row.parentId);
		while (parent) {
			if (!parent.isSection && !props.expandedIds.includes(parent.id)) return false;
			parent = rows.find((other) => other.id === parent?.parentId);
		}
		return true;
	});
	const selectable = visible.filter((row) => !row.isSection);
	const depth = (row: Row) => {
		let level = 0;
		let parent = rows.find((other) => other.id === row.parentId);
		while (parent && !parent.isSection) {
			level++;
			parent = rows.find((other) => other.id === parent?.parentId);
		}
		return level;
	};
	const select = (id: string) => {
		emit('onSelect', id);
		set({ selectedId: id });
	};

	return (
		<PreviewFrame
			component="SourceList"
			defaults={{ expandedIds: [], disabled: false, size: 'regular' }}
			fixed={['items={items}', 'contextMenuItems={menu}']}
			handlers={{
				onSelect: 'setSelectedId',
				onToggleExpand: 'toggleGroup',
				onContextMenuAction: 'runMenuAction',
			}}
			knobs={[
				{ prop: 'disabled', kind: 'boolean' },
				{ prop: 'size', kind: 'enum', options: controlSizes },
				{ prop: 'tintColor', kind: 'color' },
			]}
			layout="wide"
			preamble={sourceListPreamble}
			stageStyle={{ padding: 0, alignItems: 'stretch', justifyItems: 'start' }}
			state={state}
		>
			<div
				aria-disabled={props.disabled}
				className={cx('mac-sidebar', `mac-${props.size}`)}
				onKeyDown={(event) => {
					if (props.disabled || isFromMenu(event)) return;
					if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
					event.preventDefault();
					const index = selectable.findIndex((row) => row.id === props.selectedId);
					const next = selectable.at(Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1)));
					if (next) select(next.id);
				}}
				role="tree"
				style={props.tintColor ? { '--tint': props.tintColor } : undefined}
				tabIndex={0}
			>
				{visible.map((row) =>
					row.isSection ? (
						<div className="mac-sidebar-section" key={row.id} role="presentation">
							{row.label}
						</div>
					) : (
						<div
							aria-expanded={hasChildren(row.id) ? props.expandedIds.includes(row.id) : undefined}
							aria-selected={props.selectedId === row.id}
							className={cx('mac-sidebar-row', props.selectedId === row.id && 'is-selected')}
							key={row.id}
							onClick={(event) => {
								if (!props.disabled && !isFromMenu(event)) select(row.id);
							}}
							onContextMenu={(event) => {
								event.preventDefault();
								if (!props.disabled) setMenuFor(row.id);
							}}
							role="treeitem"
							style={{ paddingLeft: `calc(var(--row-indent) * ${depth(row)} + 0.5em)` }}
						>
							{hasChildren(row.id) ? (
								<button
									aria-label={props.expandedIds.includes(row.id) ? 'Collapse' : 'Expand'}
									className={cx('mac-disclosure', props.expandedIds.includes(row.id) && 'is-open')}
									disabled={props.disabled}
									onClick={(event) => {
										event.stopPropagation();
										const expanded = !props.expandedIds.includes(row.id);
										emit('onToggleExpand', row.id, expanded);
										set({
											expandedIds: expanded
												? [...props.expandedIds, row.id]
												: props.expandedIds.filter((id) => id !== row.id),
										});
									}}
									type="button"
								>
									<SfSymbol name="chevron.right" />
								</button>
							) : (
								<span className="mac-disclosure" />
							)}
							{row.symbolName ? <SfSymbol className="mac-sidebar-icon" name={row.symbolName} /> : null}
							<span className="mac-sidebar-label">{row.label}</span>
							{row.badge ? <span className="mac-sidebar-badge">{row.badge}</span> : null}
							{menuFor === row.id ? (
								<MacMenu
									items={contextMenu}
									onChoose={(menuItemId) => emit('onContextMenuAction', { itemId: row.id, menuItemId })}
									onClose={closeMenu}
								/>
							) : null}
						</div>
					),
				)}
			</div>
			<div className="mac-sidebar-content">{rows.find((row) => row.id === props.selectedId)?.label}</div>
		</PreviewFrame>
	);
}

const layoutSegments = [
	{ id: 'list', symbolName: 'list.bullet', tooltip: 'List' },
	{ id: 'grid', symbolName: 'square.grid.2x2', tooltip: 'Grid' },
];

const toolbarPreamble = `const items: ToolbarItemConfig[] = [
  { id: 'sidebar', kind: 'sidebarToggle' },
  { id: 'sidebar-separator', kind: 'sidebarTrackingSeparator' },
  { id: 'new', kind: 'button', label: 'New Note', symbolName: 'square.and.pencil' },
  { id: 'flex', kind: 'flexibleSpace' },
  { id: 'layout', kind: 'segmented', label: 'View', segments, selectedSegmentIndex: layoutIndex },
  { id: 'search', kind: 'search', label: 'Search', placeholder: 'Search notes', searchValue: query },
]`;

export function WindowToolbarPreview() {
	const state = usePreview<{
		title: string;
		subtitle: string;
		toolbarStyle: 'unified' | 'unifiedCompact' | 'expanded' | 'preference';
		displayMode: 'iconOnly' | 'iconAndLabel' | 'labelOnly';
		showsBaselineSeparator: boolean;
	}>({
		title: 'Notes',
		subtitle: '12 notes',
		toolbarStyle: 'unified',
		displayMode: 'iconOnly',
		showsBaselineSeparator: true,
	});
	const { props, emit } = state;
	const [layoutIndex, setLayoutIndex] = useState(0);
	const [query, setQuery] = useState('');
	const [sidebar, setSidebar] = useState(true);
	const withLabels = props.displayMode !== 'iconOnly';
	const withIcons = props.displayMode !== 'labelOnly';
	const titleAbove = props.toolbarStyle === 'expanded' || props.toolbarStyle === 'preference';

	const item = (label: string, content: ReactNode, key: string) => (
		<div className="mac-tool" key={key}>
			{content}
			{withLabels ? <span className="mac-tool-label">{label}</span> : null}
		</div>
	);
	const iconOrLabel = (symbolName: string, label: string) =>
		withIcons ? <SfSymbol name={symbolName} /> : <span className="mac-tool-text">{label}</span>;

	const title = (
		<div className="mac-titles">
			<span className="mac-title">{props.title}</span>
			{props.subtitle && props.toolbarStyle !== 'unifiedCompact' ? (
				<span className="mac-subtitle">{props.subtitle}</span>
			) : null}
		</div>
	);

	const sidebarToggle = item(
		'Sidebar',
		<button
			aria-label="Sidebar"
			className="mac-tool-button"
			onClick={() => {
				setSidebar(!sidebar);
				emit('onSidebarToggle');
			}}
			type="button"
		>
			{iconOrLabel('sidebar.leading', 'Sidebar')}
		</button>,
		'sidebar',
	);
	const tools = [
		item(
			'New Note',
			<button
				aria-label="New Note"
				className="mac-tool-button"
				onClick={() => emit('onItemPress', 'new')}
				type="button"
			>
				{iconOrLabel('square.and.pencil', 'New Note')}
			</button>,
			'new',
		),
		props.toolbarStyle === 'preference' ? null : <span className="mac-tool-flex" key="flex" />,
		item(
			'View',
			<span className="mac-tool-segmented" role="group">
				{layoutSegments.map((segment, index) => (
					<button
						aria-label={segment.tooltip}
						aria-pressed={layoutIndex === index}
						key={segment.id}
						onClick={() => {
							emit('onSegmentSelect', 'layout', index, segment.id);
							setLayoutIndex(index);
						}}
						type="button"
					>
						{iconOrLabel(segment.symbolName, segment.tooltip)}
					</button>
				))}
			</span>,
			'layout',
		),
		item(
			'Search',
			<span className="mac-tool-search">
				<SfSymbol name="magnifyingglass" />
				<input
					aria-label="Search notes"
					onChange={(event) => {
						emit('onSearchChange', 'search', event.target.value);
						setQuery(event.target.value);
					}}
					onKeyDown={(event) => {
						if (event.key === 'Enter') emit('onSearchSubmit', 'search', query);
					}}
					placeholder="Search notes"
					value={query}
				/>
			</span>,
			'search',
		),
	];

	return (
		<PreviewFrame
			component="WindowToolbar"
			defaults={{ toolbarStyle: 'unified', displayMode: 'iconOnly', showsBaselineSeparator: true }}
			fixed={['items={items}']}
			handlers={{
				onItemPress: 'onItemPress',
				onSegmentSelect: '(_id, index) => setLayoutIndex(index)',
				onSearchChange: '(_id, text) => setQuery(text)',
			}}
			knobs={[
				{ prop: 'title', kind: 'text' },
				{ prop: 'subtitle', kind: 'text' },
				{ prop: 'toolbarStyle', kind: 'enum', options: ['unified', 'unifiedCompact', 'expanded', 'preference'] },
				{ prop: 'displayMode', kind: 'enum', options: ['iconOnly', 'iconAndLabel', 'labelOnly'] },
				{ prop: 'showsBaselineSeparator', kind: 'boolean' },
			]}
			layout="wide"
			preamble={toolbarPreamble}
			stageStyle={{ padding: '1.5rem 1rem', alignItems: 'start' }}
			state={state}
		>
			<div
				className={cx(
					'mac-window',
					`mac-toolbar-${props.toolbarStyle}`,
					withLabels && 'has-labels',
					sidebar && 'has-sidebar',
				)}
			>
				<div className={cx('mac-titlebar', props.showsBaselineSeparator && 'has-separator')}>
					{titleAbove ? (
						<div className="mac-titlebar-top">
							<span className="mac-lights">
								<i />
								<i />
								<i />
							</span>
							{title}
						</div>
					) : null}
					<div className="mac-toolbar-row">
						<div className="mac-toolbar-sidebar">
							{titleAbove ? null : (
								<span className="mac-lights">
									<i />
									<i />
									<i />
								</span>
							)}
							<span className="mac-tool-flex" />
							{sidebarToggle}
						</div>
						<div className="mac-toolbar-main">
							{titleAbove ? null : title}
							{tools}
						</div>
					</div>
				</div>
				<div className="mac-window-body">
					<div className="mac-window-sidebar" />
					<div className="mac-window-content">{layoutSegments[layoutIndex]?.tooltip} of notes</div>
				</div>
			</div>
		</PreviewFrame>
	);
}
