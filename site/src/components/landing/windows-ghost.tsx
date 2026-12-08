/**
 * Where Skylog will run on Windows: a dashed outline behind the Mac window, with nothing drawn inside, because
 * nothing renders there yet.
 */
export function WindowsGhost() {
	return (
		<div className="dev win">
			<div className="plane p-ghost">
				<div className="ghost-bar">
					<span>Skylog</span>
					<b>Windows, planned</b>
					<svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.2" viewBox="0 0 60 12">
						<path d="M2 6h9" />
						<rect height="8" width="8" x="25" y="2" />
						<path d="m49 2 8 8m0-8-8 8" />
					</svg>
				</div>
				<span className="anchor" data-anchor="dev-win" style={{ left: '0', top: '0' }} />
			</div>
		</div>
	);
}
