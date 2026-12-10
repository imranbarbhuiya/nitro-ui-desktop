import project from 'virtual:project-data';

import { site } from '@/lib/site';

import { MediaDialog } from './media-dialog';

export const benchAlt =
	'Benchmark chart comparing NitroUI with AppKit, SwiftUI, GPUI, Rune, Electron, Tauri and Electrobun';

/** The measured version, the machine and the date, such as "nitro-ui-macos 0.0.4, 14-inch MacBook Pro, Apple M3, measured 2026-12-09". */
export function benchCaption() {
	const { hardware, date, version } = project.bench;
	return [version, hardware, date ? `measured ${date}` : undefined].filter(Boolean).join(', ');
}

export function Benchmark() {
	const { chart, thumbs, width = 2_640, height = 2_936 } = project.bench;
	const caption = benchCaption();
	return (
		<section aria-labelledby="perf-title" className="wrap block">
			<div className="perf">
				<div>
					<h2 id="perf-title">Measured in the open</h2>
					<p>
						A separate benchmark builds the same list app with NitroUI, AppKit, SwiftUI, GPUI, Rune, Electron, Tauri and
						Electrobun in Release mode, measures each one with the same external runner, and says where NitroUI loses.
					</p>
					<a className="textlink" href={site.bench}>
						Method, raw samples and how to run it on your Mac
					</a>
				</div>
				{chart ? (
					<MediaDialog
						label="Benchmark chart"
						trigger={
							<>
								<span className="crop">
									<img
										alt={benchAlt}
										decoding="async"
										height={height}
										loading="lazy"
										sizes="(max-width: 1100px) calc(100vw - 62px), 660px"
										src={thumbs?.[0]?.src ?? chart}
										srcSet={thumbs?.map((thumb) => `${thumb.src} ${thumb.width}w`).join(', ')}
										width={width}
									/>
								</span>
								<span className="thumb-foot">
									<span>{caption}</span>
									<span>Open the chart</span>
								</span>
							</>
						}
						triggerClassName="thumb"
					>
						<div className="scroll">
							<img
								alt={`${benchAlt}, full size`}
								decoding="async"
								height={height}
								loading="lazy"
								src={chart}
								width={width}
							/>
						</div>
					</MediaDialog>
				) : null}
			</div>
		</section>
	);
}
