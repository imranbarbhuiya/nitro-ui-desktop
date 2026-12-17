import { useState } from 'react';

import { BenchChart } from '@/components/bench-chart';
import { site } from '@/lib/site';

import { benchPlatforms } from './bench-data';
import { Compare } from './status';

import type { BenchPlatform } from './bench-data';

export function Benchmark() {
	const [platform, setPlatform] = useState<BenchPlatform | undefined>(benchPlatforms[0]);
	const windows = benchPlatforms.includes('windows');

	return (
		<section aria-labelledby="perf-title" className="wrap block" id="benchmark">
			<div className="head">
				<div>
					<p className="eyebrow">Benchmark</p>
					<h2 id="perf-title">{windows ? '100,000 rows on macOS and Windows' : '100,000 rows on macOS'}</h2>
				</div>
				<p>
					Compare app size, startup, memory and scrolling across eight frameworks on macOS
					{windows ? ', and six in the Windows preview' : ''}. Each runs the same list in a Release build on the same
					machine.
				</p>
			</div>
			{platform ? (
				<>
					<BenchChart onPlatform={setPlatform} platform={platform} />
					<Compare platform={platform} />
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
