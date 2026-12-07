import project from 'virtual:project-data';

import { site } from '@/lib/site';

import { MediaDialog } from './media-dialog';

export function WhereItRuns() {
	return (
		<section aria-labelledby="where-title" className="wrap block">
			<div className="head">
				<h2 id="where-title">Where it runs</h2>
				<p>The packages are named for the desktop, not for one operating system. macOS comes first.</p>
			</div>
			<div className="where">
				<div>
					<h3>
						macOS <span className="state live">Available</span>
					</h3>
					<p>
						AppKit views on macOS {project.minimumMacOS} or newer. Supports NitroUI {project.nitroUiVersion}. Release
						builds, signing, notarization and <code>.dmg</code> packaging from the CLI.
					</p>
					<MediaDialog
						label="Desktop Lab demo"
						onClose={(dialog) => dialog.querySelector('video')?.pause()}
						onOpen={async (dialog) => {
							try {
								await dialog.querySelector('video')?.play();
							} catch {
								// Autoplay can be refused; the controls still work.
							}
						}}
						trigger={
							<>
								<svg aria-hidden="true" height="12" viewBox="0 0 16 16" width="12">
									<path d="M4 2.5v11l9-5.5z" fill="currentColor" />
								</svg>
								Watch the Desktop Lab demo
							</>
						}
						triggerClassName="play"
					>
						<video controls playsInline preload="none" src={site.demoVideo} />
					</MediaDialog>
				</div>
				<div>
					<h3>
						Windows <span className="state planned">Planned</span>
					</h3>
					<p>Work starts after macOS. There is no Windows code yet.</p>
				</div>
				<div>
					<h3>
						iOS and Android <span className="state">Unchanged</span>
					</h3>
					<p>
						NitroUI builds them as before, from the same <code>src/</code>.
					</p>
				</div>
			</div>
		</section>
	);
}
