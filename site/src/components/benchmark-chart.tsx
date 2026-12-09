import project from 'virtual:project-data';

import { benchAlt, benchCaption } from '@/components/landing/benchmark';
import { site } from '@/lib/site';

/** The latest benchmark chart on the docs page, linking to the full-size image. */
export function BenchmarkChart() {
	const { chart, thumbs, width = 2_640, height = 2_936 } = project.bench;
	if (!chart) return null;
	return (
		<figure>
			<a href={chart}>
				<img
					alt={benchAlt}
					decoding="async"
					height={height}
					loading="lazy"
					sizes="(max-width: 768px) 100vw, 760px"
					src={thumbs?.[0]?.src ?? chart}
					srcSet={thumbs?.map((thumb) => `${thumb.src} ${thumb.width}w`).join(', ')}
					width={width}
				/>
			</a>
			<figcaption>
				{benchCaption()}. Open the image for full size, or read the numbers in the{' '}
				<a href={site.bench}>benchmark repository</a>.
			</figcaption>
		</figure>
	);
}
