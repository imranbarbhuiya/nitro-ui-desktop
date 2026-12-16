import { useState } from 'react';

import { BenchChart } from '@/components/bench-chart';
import { benchPlatforms } from '@/components/landing/bench-data';
import { site } from '@/lib/site';

import type { BenchPlatform } from '@/components/landing/bench-data';

/** The latest benchmark runs on the docs page, or a pointer to the repository when the build couldn't read them. */
export function BenchmarkChart() {
	const [platform, setPlatform] = useState<BenchPlatform | undefined>(benchPlatforms[0]);
	if (!platform) {
		return (
			<p>
				The latest results are in the <a href={site.bench}>benchmark repository</a>.
			</p>
		);
	}
	return (
		<div className="not-prose">
			<BenchChart onPlatform={setPlatform} platform={platform} />
		</div>
	);
}
