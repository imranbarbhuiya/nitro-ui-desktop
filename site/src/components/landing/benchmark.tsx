import { BenchChart } from '@/components/bench-chart';
import { site } from '@/lib/site';

import { benchEntries } from './bench-data';
import { Compare } from './status';

export function Benchmark() {
	return (
		<section aria-labelledby="perf-title" className="wrap block" id="benchmark">
			<div className="head">
				<div>
					<p className="eyebrow">Benchmark</p>
					<h2 id="perf-title">100,000 rows on macOS</h2>
				</div>
				<p>
					Compare app size, startup, memory and scrolling across eight frameworks. Each runs the same list in a Release
					build on the same machine.
				</p>
			</div>
			{benchEntries ? (
				<>
					<BenchChart />
					<Compare />
				</>
			) : (
				<p className="bench-missing">
					<a className="textlink" href={site.bench}>
						The latest results, the method and the raw samples are in the benchmark repository
					</a>
				</p>
			)}
		</section>
	);
}
