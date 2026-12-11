import { BenchChart } from '@/components/bench-chart';
import { benchEntries } from '@/components/landing/bench-data';
import { site } from '@/lib/site';

/** The latest benchmark run on the docs page, or a pointer to the repository when the build couldn't read it. */
export function BenchmarkChart() {
	if (!benchEntries) {
		return (
			<p>
				The latest results are in the <a href={site.bench}>benchmark repository</a>.
			</p>
		);
	}
	return (
		<div className="not-prose">
			<BenchChart />
		</div>
	);
}
