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
					<h2 id="perf-title">Measured in the open</h2>
				</div>
				<p>
					A separate benchmark builds the same 100,000-row list app with NitroUI, AppKit, SwiftUI, GPUI, Rune, Electron,
					Tauri and Electrobun in Release mode, and measures each with the same external runner. NitroUI isn’t first at
					everything, and the tabs say where.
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
