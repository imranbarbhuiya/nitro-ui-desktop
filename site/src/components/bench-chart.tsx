import { useEffect, useRef, useState } from 'react';

import {
	benchCaption,
	benchNotes,
	benchPlatforms,
	benchRuns,
	describe,
	metrics,
	ordinal,
	placeOf,
	platformNames,
	ranked,
} from '@/components/landing/bench-data';
import { site } from '@/lib/site';

import type { BenchPlatform } from '@/components/landing/bench-data';
import type { KeyboardEvent } from 'react';

interface BenchChartProps {
	/** The platform whose latest run is shown. */
	readonly platform: BenchPlatform;
	readonly onPlatform: (platform: BenchPlatform) => void;
}

/**
 * A platform's latest benchmark run as a ranked bar chart, one measure at a time. Each tab carries NitroUI's own
 * number and place, so where it wins and where it loses is on the page before anything is clicked. Every bar is
 * labelled with its framework and value, so nothing is read from colour or from a tooltip alone. When the bench
 * repository has runs on both platforms, a switch above the tabs picks one.
 */
export function BenchChart({ platform, onPlatform }: BenchChartProps) {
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

	const run = benchRuns[platform];
	if (!run) return null;
	const { entries } = run;
	const metric = metrics[index];
	const rows = ranked(entries, metric);
	const longest = Math.max(...rows.map((row) => row.value));
	const ours = rows.find((row) => row.entry.ours);
	// NitroUI's own processes alone, when the ranked CPU also counts the compositor.
	const ownRows = metric.own ? ranked(entries, { ...metric, key: metric.own }) : [];
	const ourOwn = ownRows.find((row) => row.entry.ours);
	const ties = rows.filter((row) => ours && !row.entry.ours && row.value === ours.value).map((row) => row.entry.label);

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
			{benchPlatforms.length > 1 ? (
				<div aria-label="Platform" className="bc-platforms" role="group">
					{benchPlatforms.map((option) => (
						<button aria-pressed={option === platform} key={option} onClick={() => onPlatform(option)} type="button">
							{platformNames[option]}
							{option === 'windows' ? <span className="bc-preview">Preview</span> : null}
						</button>
					))}
				</div>
			) : null}
			<div aria-label="Measure" className="bc-tabs" role="tablist" style={{ '--bc-tabs': metrics.length }}>
				{metrics.map((entry, tab) => {
					const tabRows = ranked(entries, entry);
					const mine = tabRows.find((row) => row.entry.ours);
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
									<small>{placeOf(mine, tabRows.length)}</small>
								</>
							) : null}
						</button>
					);
				})}
			</div>
			<div aria-labelledby={`bench-tab-${index}`} className="bc-panel" id="bench-panel" role="tabpanel">
				<p className="bc-what">
					{describe(metric, platform, ours?.entry)} Lower is better.
					{ties.length > 0 ? ` NitroUI ties ${ties.join(' and ')}.` : null}
					{ours && ours.first !== ours.last
						? ` NitroUI's ${metric.sample}s overlap those of the frameworks around it, so its place is anywhere from ${ordinal(ours.first)} to ${ordinal(ours.last)}.`
						: null}
					{ourOwn
						? ` Without dwm.exe, NitroUI uses ${metric.format(ourOwn.value)}, ${placeOf(ourOwn, ownRows.length)}.`
						: null}
				</p>
				{/* Keyed by platform and measure, so the bars grow in again each time another one is shown. */}
				<ol className={seen ? 'bc-rows in' : 'bc-rows'} key={`${platform}-${metric.key}`}>
					{rows.map((row) => {
						const share = longest > 0 ? row.value / longest : 0;
						const compared = ours && !row.entry.ours ? compareToOurs(row.value, ours.value) : undefined;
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
								{compared === undefined ? null : (
									<span className="bc-tip" role="tooltip">
										<b>{metric.format(row.value)}</b> {row.entry.label}, drawn by {row.entry.renders}. {compared}
									</span>
								)}
							</li>
						);
					})}
				</ol>
			</div>
			<p className="bc-foot">
				<span>{benchCaption(run)}.</span>{' '}
				{benchNotes(run).map((note) => (
					<span key={note}>{note} </span>
				))}
				<a href={run.summaryUrl}>Every number</a>, <a href={site.bench}>method, raw samples and how to run it</a>.
			</p>
		</div>
	);
}

/** "1.4×", "15×": how many times one value is of another. */
function formatTimes(times: number) {
	return `${times.toLocaleString('en-US', { maximumFractionDigits: times < 10 ? 1 : 0 })}×`;
}

/**
 * `value` against NitroUI's `ours`: "2.2× NitroUI’s" or "26× less than NitroUI", and within 1.5× as a percentage, so
 * near-equal values don't read "1×". A ratio against 0 means nothing, so a 0 on either side is only "more" or "less".
 */
function compareToOurs(value: number, ours: number) {
	if (value === ours) return 'The same as NitroUI.';
	if (value === 0 || ours === 0) return value > ours ? 'More than NitroUI.' : 'Less than NitroUI.';
	const times = value / ours;
	const larger = times >= 1;
	const ratio = larger ? times : 1 / times;
	if (ratio >= 1.5) return larger ? `${formatTimes(ratio)} NitroUI’s.` : `${formatTimes(ratio)} less than NitroUI.`;
	const percent = Math.round(Math.abs(times - 1) * 100);
	if (percent === 0) return 'About the same as NitroUI.';
	return `${percent}% ${larger ? 'more' : 'less'} than NitroUI.`;
}
