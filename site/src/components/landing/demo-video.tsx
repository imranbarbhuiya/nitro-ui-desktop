import { useState } from 'react';

import poster from '@/assets/desktop-lab-poster-720.webp';
import posterLarge from '@/assets/desktop-lab-poster-1440.webp';
import video from '@/assets/desktop-lab.mp4';

/** The Desktop Lab recording: a poster until it's played, so the page doesn't load the video up front. */
export function DemoVideo() {
	const [playing, setPlaying] = useState(false);
	return (
		<section aria-labelledby="demo-title" className="wrap block">
			<div className="perf">
				<div>
					<h2 id="demo-title">See it running</h2>
					<p>
						Desktop Lab, the demo app in the repository, on macOS: a 100,000-row inbox, Liquid Glass, native controls,
						and windows, menus, dialogs and the Dock badge from the desktop APIs.
					</p>
				</div>
				<div className="video">
					{playing ? (
						<video
							autoPlay
							controls
							height={960}
							playsInline
							poster={posterLarge}
							ref={(node) => node?.focus()}
							src={video}
							width={1_440}
						/>
					) : (
						<button aria-label="Play the Desktop Lab demo" onClick={() => setPlaying(true)} type="button">
							<img
								alt=""
								decoding="async"
								height={960}
								loading="lazy"
								sizes="(max-width: 1100px) calc(100vw - 32px), 690px"
								src={poster}
								srcSet={`${poster} 720w, ${posterLarge} 1440w`}
								width={1_440}
							/>
							<span aria-hidden="true" className="play-badge">
								<svg height="22" viewBox="0 0 16 16" width="22">
									<path d="M4 2.5v11l9-5.5z" fill="currentColor" />
								</svg>
							</span>
						</button>
					)}
					<p className="video-foot">One minute, no sound. Recorded with nitro-ui-macos 0.0.2.</p>
				</div>
			</div>
		</section>
	);
}
