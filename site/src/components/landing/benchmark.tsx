import project from 'virtual:project-data';

import { site } from '@/lib/site';

import { MediaDialog } from './media-dialog';

const alt = 'Benchmark chart comparing NitroUI with AppKit, SwiftUI, GPUI, Electron, Tauri and Electrobun';

export function Benchmark() {
	const { chart, thumbs, hardware, date, version, width = 2_640, height = 2_936 } = project.bench;
	const caption = [version, hardware, date ? `measured ${date}` : undefined].filter(Boolean).join(', ');
	return (
		<section aria-labelledby="perf-title" className="wrap block">
			<div className="perf">
				<div>
					<h2 id="perf-title">Measured in the open</h2>
					<p>
						A separate benchmark builds the same list app with NitroUI, AppKit, SwiftUI, GPUI, Electron, Tauri and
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
										alt={alt}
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
								alt={`${alt}, full size`}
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
