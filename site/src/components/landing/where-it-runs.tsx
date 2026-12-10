import { Link } from '@tanstack/react-router';
import project from 'virtual:project-data';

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
					<p>
						<Link className="textlink" params={{ _splat: 'parity' }} to="/docs/$">
							See what works on macOS
						</Link>
					</p>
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
