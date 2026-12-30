import GithubSlugger from 'github-slugger';
import { ChevronDown, X } from 'lucide-react';
import { createContext, use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { parityStatusClass, parityStatuses } from '@/lib/parity';

import type { ParityRow, ParityStatus } from '@/lib/parity';
import type { KeyboardEvent, ReactNode } from 'react';

/** The rows of the parity document, provided on the parity page. */
export const ParityContext = createContext<ParityRow[]>([]);

function label(row: ParityRow) {
	return row.member ? `${row.spec}.${row.member}` : row.spec;
}

/** A status in the page's address, like `equivalent` for "Mac equivalent". */
const statusParam = (status: ParityStatus) => parityStatusClass[status].replace('is-', '');

interface Filters {
	query: string;
	statuses: ParityStatus[];
	packageName: string;
	/** The member whose notes are open, as its label. */
	member: string;
}

const noFilters: Filters = { query: '', statuses: [...parityStatuses], packageName: '', member: '' };

function readFilters(search: string): Filters {
	const params = new URLSearchParams(search);
	const statuses = params.get('status')?.split(',');
	return {
		query: params.get('q') ?? '',
		statuses: statuses
			? parityStatuses.filter((status) => statuses.includes(statusParam(status)))
			: [...parityStatuses],
		packageName: params.get('package') ?? '',
		member: params.get('member') ?? '',
	};
}

/**
 * Keeps the filters in the page's address, so a filtered map can be linked to. The address changes without a router
 * navigation: the page's data is the same, and a navigation per keystroke would reload it and move the scroll.
 */
function writeFilters({ query, statuses, packageName, member }: Filters) {
	const url = new URL(window.location.href);
	const set = (name: string, value: string) => {
		if (value) url.searchParams.set(name, value);
		else url.searchParams.delete(name);
	};
	set('q', query.trim());
	// With every status off the parameter stays, empty: without it, the link would show them all.
	if (statuses.length === parityStatuses.length) url.searchParams.delete('status');
	else url.searchParams.set('status', statuses.map((status) => statusParam(status)).join(','));
	set('package', packageName);
	set('member', member);
	if (url.href === window.location.href) return;
	// The router wraps `history.replaceState` to follow every change; the prototype's method is the browser's own.
	History.prototype.replaceState.call(window.history, window.history.state, '', url);
}

const resultLimit = 40;

/** Where the notes of the chosen square go: under it, or above it near the bottom of the window. */
interface Placement {
	top: number;
	left: number;
	arrow: number;
	above: boolean;
}

/** Every spec member as a square colored by its status, with filters and the notes of the chosen one. */
export function ParityMap() {
	const rows = use(ParityContext);
	const [filters, setFilters] = useState(noFilters);
	const [inAddress, setInAddress] = useState(false);
	const [placement, setPlacement] = useState<Placement>();
	const root = useRef<HTMLElement>(null);
	const popover = useRef<HTMLDivElement>(null);
	const { query, statuses, packageName } = filters;

	const packages = useMemo(() => [...new Set(rows.map((row) => row.package))], [rows]);
	const anchors = useMemo(() => {
		// The same ids the headings of the tables below get.
		const slugger = new GithubSlugger();
		return new Map(packages.map((name) => [name, slugger.slug(name)]));
	}, [packages]);
	const counts = useMemo(
		() => new Map(parityStatuses.map((status) => [status, rows.filter((row) => row.status === status).length])),
		[rows],
	);
	const specs = useMemo(
		() =>
			packages.map((name) => {
				const inPackage = rows.filter((row) => row.package === name);
				return {
					name,
					specs: [...new Set(inPackage.map((row) => row.spec))].map((spec) => ({
						spec,
						rows: inPackage.filter((row) => row.spec === spec),
					})),
				};
			}),
		[packages, rows],
	);

	// A linked view is applied after the page hydrates, since the prerendered page has no filters.
	useEffect(() => {
		setFilters(readFilters(window.location.search));
		setInAddress(true);
	}, []);
	useEffect(() => {
		if (!inAddress) return undefined;
		const timer = setTimeout(() => writeFilters(filters), 250);
		return () => clearTimeout(timer);
	}, [filters, inAddress]);

	const needle = query.trim().toLowerCase();
	const matches = (row: ParityRow) =>
		statuses.includes(row.status) &&
		(packageName === '' || row.package === packageName) &&
		(needle === '' || `${label(row)} ${row.notes}`.toLowerCase().includes(needle));
	const matched = rows.filter(matches);
	const filtered = matched.length !== rows.length;
	// A member the filters hide can't stay open.
	const selected = filters.member ? matched.find((row) => label(row) === filters.member) : undefined;
	const selectedIndex = selected ? rows.indexOf(selected) : -1;
	// One square is in the tab order; the arrow keys move between the rest.
	const tabStop = selectedIndex === -1 ? rows.indexOf(matched[0] ?? rows[0]) : selectedIndex;

	const update = (patch: Partial<Filters>) => setFilters((current) => ({ ...current, ...patch }));
	const toggleStatus = (status: ParityStatus) =>
		update({
			statuses: statuses.includes(status) ? statuses.filter((other) => other !== status) : [...statuses, status],
		});
	const cell = (index: number) => root.current?.querySelector<HTMLElement>(`[data-cell="${index}"]`);
	const close = useCallback((refocus: boolean) => {
		if (refocus) root.current?.querySelector<HTMLElement>('.pm-cell[aria-expanded="true"]')?.focus();
		setFilters((current) => ({ ...current, member: '' }));
	}, []);

	// Places the notes next to the chosen square, inside the map.
	useLayoutEffect(() => {
		const map = root.current;
		const target = selectedIndex === -1 ? undefined : map?.querySelector<HTMLElement>(`[data-cell="${selectedIndex}"]`);
		const box = popover.current;
		if (!map || !target || !box) {
			setPlacement(undefined);
			return undefined;
		}
		const place = () => {
			const bounds = map.getBoundingClientRect();
			const square = target.getBoundingClientRect();
			const gap = 10;
			const width = box.offsetWidth;
			const height = box.offsetHeight;
			const center = square.left + square.width / 2 - bounds.left;
			const left = Math.max(8, Math.min(center - width / 2, bounds.width - width - 8));
			const above = square.bottom + gap + height > window.innerHeight && square.top - gap - height > 0;
			setPlacement({
				left,
				top: above ? square.top - bounds.top - gap - height : square.bottom - bounds.top + gap,
				arrow: Math.max(14, Math.min(center - left, width - 14)),
				above,
			});
		};
		place();
		const observer = new ResizeObserver(place);
		observer.observe(map);
		return () => observer.disconnect();
	}, [selectedIndex]);

	// Escape or a click outside closes the notes.
	useEffect(() => {
		if (selectedIndex === -1) return undefined;
		const onKey = (event: KeyboardEvent | globalThis.KeyboardEvent) => {
			if (event.key !== 'Escape') return;
			close(root.current?.contains(document.activeElement) ?? false);
		};
		const onPointer = (event: PointerEvent) => {
			const target = event.target as Element | null;
			if (!target?.closest('.pm-pop, .pm-cell, .pm-results')) close(false);
		};
		document.addEventListener('keydown', onKey);
		document.addEventListener('pointerdown', onPointer);
		return () => {
			document.removeEventListener('keydown', onKey);
			document.removeEventListener('pointerdown', onPointer);
		};
	}, [close, selectedIndex]);

	const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
		const from = (event.target as HTMLElement).closest<HTMLElement>('.pm-cell');
		if (!from || !root.current) return;
		const all = [...root.current.querySelectorAll<HTMLElement>('.pm-cell')];
		const cells = filtered ? all.filter((other) => !other.classList.contains('is-dim') || other === from) : all;
		const at = cells.indexOf(from);
		let next: HTMLElement | undefined;
		if (event.key === 'ArrowRight') next = cells[at + 1];
		else if (event.key === 'ArrowLeft') next = cells[at - 1];
		else if (event.key === 'Home') next = cells[0];
		else if (event.key === 'End') next = cells.at(-1);
		else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			// The nearest square in the closest row above or below.
			const here = from.getBoundingClientRect();
			const down = event.key === 'ArrowDown';
			let best = Number.POSITIVE_INFINITY;
			for (const other of cells) {
				const there = other.getBoundingClientRect();
				const rows = down ? there.top - here.top : here.top - there.top;
				if (rows < 4) continue;
				const distance = rows * 4 + Math.abs(there.left - here.left);
				if (distance < best) {
					best = distance;
					next = other;
				}
			}
		} else return;
		event.preventDefault();
		if (!next) return;
		next.focus();
		// With notes open, they follow the square in focus.
		if (selected) update({ member: next.dataset.member ?? '' });
	};

	const status = (row: ParityRow) => <span className={`pm-status ${parityStatusClass[row.status]}`}>{row.status}</span>;

	return (
		<section aria-label="Parity map" className="pm not-prose" ref={root}>
			<div
				aria-label={parityStatuses.map((value) => `${counts.get(value)} ${value}`).join(', ')}
				className="pm-bar"
				role="img"
			>
				{parityStatuses.map((value) =>
					counts.get(value) ? (
						<span className={parityStatusClass[value]} key={value} style={{ flexGrow: counts.get(value) }} />
					) : null,
				)}
			</div>
			<div className="pm-controls">
				<div aria-label="Statuses" className="pm-legend" role="group">
					{parityStatuses.map((value) => (
						<button
							aria-pressed={statuses.includes(value)}
							className="pm-chip"
							key={value}
							onClick={() => toggleStatus(value)}
							type="button"
						>
							<i className={parityStatusClass[value]} />
							{value}
							<span>{counts.get(value)}</span>
						</button>
					))}
				</div>
				<div className="pm-filters">
					<input
						aria-label="Filter by spec, member or note"
						className="pm-search"
						onChange={(event) => update({ query: event.target.value })}
						placeholder="Filter by spec, member or note"
						type="search"
						value={query}
					/>
					<select
						aria-label="Package"
						onChange={(event) => update({ packageName: event.target.value })}
						value={packageName}
					>
						<option value="">All packages</option>
						{packages.map((name) => (
							<option key={name} value={name}>
								{name}
							</option>
						))}
					</select>
				</div>
			</div>
			<p aria-live="polite" className="pm-count">
				{filtered ? `${matched.length} of ${rows.length} members` : `${rows.length} members`}
				{filtered ? (
					<button className="pm-reset" onClick={() => setFilters(noFilters)} type="button">
						Reset filters
					</button>
				) : (
					<span className="pm-hint">Select a square to see how that member works on macOS.</span>
				)}
			</p>
			{/* Every square stays in place while the filters change, so the page below doesn't move. */}
			<div className="pm-packages" onKeyDown={moveFocus}>
				{specs.map((group) => (
					<div className="pm-package" key={group.name}>
						<div className="pm-package-head">
							<code>{group.name}</code>
							<a href={`#${anchors.get(group.name)}`}>
								Table<span className="sr-only">{` of ${group.name}`}</span>
							</a>
						</div>
						<div className="pm-specs">
							{group.specs.map(({ spec, rows: members }) => (
								<div className="pm-spec" key={spec}>
									<span className="pm-spec-name">{spec}</span>
									<div className="pm-cells">
										{members.map((row) => {
											const index = rows.indexOf(row);
											const open = row === selected;
											return (
												<button
													aria-controls={open ? 'pm-pop' : undefined}
													aria-expanded={open}
													aria-label={`${label(row)}: ${row.status}`}
													className={`pm-cell ${parityStatusClass[row.status]}${matches(row) ? '' : ' is-dim'}`}
													data-cell={index}
													data-member={label(row)}
													key={label(row)}
													onClick={() => update({ member: open ? '' : label(row) })}
													tabIndex={index === tabStop ? 0 : -1}
													title={`${label(row)}: ${row.status}`}
													type="button"
												/>
											);
										})}
									</div>
								</div>
							))}
						</div>
					</div>
				))}
			</div>
			<div
				aria-live="polite"
				className={`pm-pop${placement?.above ? ' is-above' : ''}`}
				hidden={!selected}
				id="pm-pop"
				ref={popover}
				style={
					placement
						? { top: placement.top, left: placement.left, '--pm-arrow': `${placement.arrow}px` }
						: { visibility: 'hidden' }
				}
			>
				{selected ? (
					<>
						<div className="pm-pop-head">
							<code>{label(selected)}</code>
							{status(selected)}
							<button aria-label="Close" className="pm-pop-close" onClick={() => close(true)} type="button">
								<X aria-hidden />
							</button>
						</div>
						<p>{selected.notes || 'No notes.'}</p>
						<a className="pm-pop-link" href={`#${anchors.get(selected.package)}`}>
							{`In the ${selected.package} table`}
						</a>
					</>
				) : null}
			</div>
			{matched.length === 0 ? (
				<div className="pm-empty">
					<p>No members match these filters.</p>
					<button className="pm-reset" onClick={() => setFilters(noFilters)} type="button">
						Reset filters
					</button>
				</div>
			) : null}
			{needle !== '' && matched.length > 0 ? (
				<ul aria-label="Matching members" className="pm-results">
					{matched.slice(0, resultLimit).map((row) => (
						<li key={`${row.package}-${label(row)}`}>
							<button
								onClick={() => {
									update({ member: label(row) });
									const target = cell(rows.indexOf(row));
									target?.scrollIntoView({ block: 'center' });
									target?.focus({ preventScroll: true });
								}}
								type="button"
							>
								<i className={parityStatusClass[row.status]} />
								<code>{label(row)}</code>
								<span>{row.notes}</span>
							</button>
						</li>
					))}
					{matched.length > resultLimit ? (
						<li className="pm-more">{`${matched.length - resultLimit} more; narrow the filter to see them.`}</li>
					) : null}
				</ul>
			) : null}
		</section>
	);
}

function isLinkTo(event: MouseEvent, anchor: string) {
	const link = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[href]');
	if (!link) return false;
	const url = new URL(link.href);
	return url.pathname === window.location.pathname && decodeURIComponent(url.hash) === `#${anchor}`;
}

/**
 * A package's table, folded away until it is asked for: by its summary, a link to its heading, or an address that
 * ends in its heading's `#anchor`. The rows are in the page either way, for search and for readers without scripts.
 */
export function ParityTable({
	anchor,
	name,
	counts,
	children,
}: {
	readonly anchor: string;
	readonly name: string;
	/** `[{ status, count }]` as JSON, from `rehypeParityMap`. */
	readonly counts: string;
	readonly children: ReactNode;
}) {
	const details = useRef<HTMLDetailsElement>(null);
	const statuses = useMemo(() => JSON.parse(counts) as { status: ParityStatus; count: number }[], [counts]);
	const total = statuses.reduce((sum, { count }) => sum + count, 0);

	useEffect(() => {
		const open = () => {
			if (details.current) details.current.open = true;
		};
		const onHash = () => {
			if (decodeURIComponent(window.location.hash) === `#${anchor}`) open();
		};
		const onClick = (event: MouseEvent) => {
			if (isLinkTo(event, anchor)) open();
		};
		onHash();
		window.addEventListener('hashchange', onHash);
		document.addEventListener('click', onClick);
		return () => {
			window.removeEventListener('hashchange', onHash);
			document.removeEventListener('click', onClick);
		};
	}, [anchor]);

	return (
		<details className="pm-table" ref={details}>
			<summary>
				<ChevronDown aria-hidden className="pm-table-chevron" />
				<span className="pm-table-title">
					{`${total} ${total === 1 ? 'member' : 'members'} of `}
					<code>{name}</code>
				</span>
				<span className="pm-table-counts">
					{statuses.map(({ status, count }) => (
						<span className={`pm-status ${parityStatusClass[status]}`} key={status}>{`${count} ${status}`}</span>
					))}
				</span>
			</summary>
			{children}
		</details>
	);
}
