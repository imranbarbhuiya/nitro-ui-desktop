import GithubSlugger from 'github-slugger';
import { createContext, use, useMemo, useState } from 'react';

import { parityStatuses } from '@/lib/parity';

import type { ParityRow, ParityStatus } from '@/lib/parity';

/** The rows of the parity document, provided on the parity page. */
export const ParityContext = createContext<ParityRow[]>([]);

const statusClass: Record<ParityStatus, string> = {
	works: 'is-works',
	'Mac equivalent': 'is-equivalent',
	'no-op by design': 'is-noop',
	missing: 'is-missing',
};

function label(row: ParityRow) {
	return row.member ? `${row.spec}.${row.member}` : row.spec;
}

/** Every spec member as a square colored by its status, with filters and the notes of the chosen one. */
export function ParityMap() {
	const rows = use(ParityContext);
	const [query, setQuery] = useState('');
	const [shownStatuses, setShownStatuses] = useState<ParityStatus[]>([...parityStatuses]);
	const [packageName, setPackageName] = useState('');
	const [selected, setSelected] = useState<ParityRow>();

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

	const needle = query.trim().toLowerCase();
	const matches = (row: ParityRow) =>
		shownStatuses.includes(row.status) &&
		(packageName === '' || row.package === packageName) &&
		(needle === '' || `${label(row)} ${row.notes}`.toLowerCase().includes(needle));
	const matched = rows.filter(matches);

	const toggleStatus = (status: ParityStatus) =>
		setShownStatuses((current) =>
			current.includes(status) ? current.filter((other) => other !== status) : [...current, status],
		);

	return (
		<section aria-label="Parity map" className="pm not-prose">
			<div
				aria-label={parityStatuses.map((status) => `${counts.get(status)} ${status}`).join(', ')}
				className="pm-bar"
				role="img"
			>
				{parityStatuses.map((status) =>
					counts.get(status) ? (
						<span className={statusClass[status]} key={status} style={{ flexGrow: counts.get(status) }} />
					) : null,
				)}
			</div>
			<div className="pm-controls">
				<div aria-label="Statuses" className="pm-legend" role="group">
					{parityStatuses.map((status) => (
						<button
							aria-pressed={shownStatuses.includes(status)}
							className="pm-chip"
							key={status}
							onClick={() => toggleStatus(status)}
							type="button"
						>
							<i className={statusClass[status]} />
							{status}
							<span>{counts.get(status)}</span>
						</button>
					))}
				</div>
				<div className="pm-filters">
					<input
						aria-label="Filter by spec, member or note"
						className="pm-search"
						onChange={(event) => setQuery(event.target.value)}
						placeholder="Filter by spec, member or note"
						type="search"
						value={query}
					/>
					<select aria-label="Package" onChange={(event) => setPackageName(event.target.value)} value={packageName}>
						<option value="">All packages</option>
						{packages.map((name) => (
							<option key={name} value={name}>
								{name}
							</option>
						))}
					</select>
				</div>
			</div>
			<p className="pm-count">
				{matched.length === rows.length ? `${rows.length} members` : `${matched.length} of ${rows.length} members`}
			</p>
			<div className="pm-packages">
				{packages.map((name) => {
					const specs = [...new Set(rows.filter((row) => row.package === name).map((row) => row.spec))];
					const visible = specs.filter((spec) =>
						rows.some((row) => row.package === name && row.spec === spec && matches(row)),
					);
					if (visible.length === 0) return null;
					return (
						<div className="pm-package" key={name}>
							<div className="pm-package-head">
								<code>{name}</code>
								<a href={`#${anchors.get(name)}`}>Table</a>
							</div>
							<div className="pm-specs">
								{visible.map((spec) => (
									<div className="pm-spec" key={spec}>
										<span className="pm-spec-name">{spec}</span>
										<div className="pm-cells">
											{rows
												.filter((row) => row.package === name && row.spec === spec)
												.map((row) => (
													<button
														aria-label={`${label(row)}: ${row.status}`}
														aria-pressed={selected === row}
														className={`pm-cell ${statusClass[row.status]}${matches(row) ? '' : ' is-dim'}`}
														key={label(row)}
														onClick={() => setSelected(selected === row ? undefined : row)}
														title={`${label(row)}: ${row.status}`}
														type="button"
													/>
												))}
										</div>
									</div>
								))}
							</div>
						</div>
					);
				})}
			</div>
			<div aria-live="polite" className="pm-detail">
				{selected ? (
					<>
						<div className="pm-detail-head">
							<code>{label(selected)}</code>
							<span className={`pm-status ${statusClass[selected.status]}`}>{selected.status}</span>
							<span className="pm-detail-package">{selected.package}</span>
						</div>
						<p>{selected.notes}</p>
					</>
				) : (
					<p className="pm-hint">Select a square to see how that member works on macOS.</p>
				)}
			</div>
			{needle === '' ? null : (
				<ul className="pm-results">
					{matched.slice(0, 40).map((row) => (
						<li key={`${row.package}-${label(row)}`}>
							<button onClick={() => setSelected(row)} type="button">
								<i className={statusClass[row.status]} />
								<code>{label(row)}</code>
								<span>{row.notes}</span>
							</button>
						</li>
					))}
					{matched.length > 40 ? (
						<li className="pm-more">{`${matched.length - 40} more; narrow the filter to see them.`}</li>
					) : null}
				</ul>
			)}
		</section>
	);
}
