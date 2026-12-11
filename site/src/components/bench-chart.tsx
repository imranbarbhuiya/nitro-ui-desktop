import { useEffect, useRef, useState } from 'react';
import project from 'virtual:project-data';

import { benchCaption, benchEntries, metrics, ordinal, ranked } from '@/components/landing/bench-data';
import { site } from '@/lib/site';

import type { KeyboardEvent } from 'react';

/**
 * The latest benchmark run as a ranked bar chart, one measure at a time. Each tab carries NitroUI's own number and
 * place, so where it wins and where it loses is on the page before anything is clicked. Every bar is labelled with
 * its framework and value, so nothing is read from colour or from a tooltip alone.
 */
export function BenchChart() {
	const [index, setIndex] = useState(0);
	const [seen, setSeen] = useState(false);
	const chartRef = useRef<HTMLDivElement>(null);

	// The bars grow in when the chart scrolls into view, not while it is off screen.
	useEffect(() => {
		const chart = chartRef.current;
		if (!chart) return;
		const observer = new IntersectionObserver(
			([entry]) => {
				if (!entry.isIntersecting) return;
				setSeen(true);
				observer.disconnect();
			},
			{ threshold: 0.35 },
		);
		observer.observe(chart);
		return () => observer.disconnect();
	}, []);

	const entries = benchEntries;
	if (!entries) return null;
	const metric = metrics[index];
	const rows = ranked(entries, metric);
	const longest = Math.max(...rows.map((row) => row.value));
	const ours = rows.find((row) => row.entry.ours);

	const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
		if (step === undefined) return;
		event.preventDefault();
		const next = (index + step + metrics.length) % metrics.length;
		setIndex(next);
		event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
	};

	return (
		<div className="bench-chart" ref={chartRef}>
			<div aria-label="Measure" className="bc-tabs" role="tablist">
				{metrics.map((entry, tab) => {
					const mine = ranked(entries, entry).find((row) => row.entry.ours);
					return (
						<button
							aria-controls="bench-panel"
							aria-selected={tab === index}
							id={`bench-tab-${tab}`}
							key={entry.key}
							onClick={() => setIndex(tab)}
							onKeyDown={onTabKey}
							role="tab"
							tabIndex={tab === index ? 0 : -1}
							type="button"
						>
							<span>{entry.name}</span>
							{mine ? (
								<>
									<b>{entry.format(mine.value)}</b>
									<small>
										{ordinal(mine.place)} of {entries.length}
									</small>
								</>
							) : null}
						</button>
					);
				})}
			</div>
			<div aria-labelledby={`bench-tab-${index}`} className="bc-panel" id="bench-panel" role="tabpanel">
				<p className="bc-what">{metric.what} Lower is better.</p>
				{/* Keyed by measure, so the bars grow in again each time another one is shown. */}
				<ol className={seen ? 'bc-rows in' : 'bc-rows'} key={metric.key}>
					{rows.map((row) => {
						const share = row.value / longest;
						const times = ours && !row.entry.ours ? row.value / ours.value : undefined;
						return (
							<li className={row.entry.ours ? 'ours' : undefined} key={row.entry.id} style={{ '--share': share }}>
								<span className="bc-name">
									{row.entry.label}
									<small>{row.entry.renders}</small>
								</span>
								<span className="bc-track">
									<i />
									<b>{metric.format(row.value)}</b>
								</span>
								{times === undefined ? null : (
									<span className="bc-tip" role="tooltip">
										<b>{metric.format(row.value)}</b> {row.entry.label}, drawn by {row.entry.renders}.{' '}
										{times >= 1 ? `${formatTimes(times)} NitroUI’s.` : `${formatTimes(1 / times)} less than NitroUI.`}
									</span>
								)}
							</li>
						);
					})}
				</ol>
			</div>
			<p className="bc-foot">
				<span>{benchCaption()}.</span>{' '}
				{project.bench.summaryUrl ? <a href={project.bench.summaryUrl}>Every number</a> : null}
				{project.bench.summaryUrl ? ', ' : null}
				<a href={site.bench}>method, raw samples and how to run it</a>.
			</p>
		</div>
	);
}

/** "1.4×", "15×": how many times one value is of another. */
function formatTimes(times: number) {
	return `${times.toLocaleString('en-US', { maximumFractionDigits: times < 10 ? 1 : 0 })}×`;
}
