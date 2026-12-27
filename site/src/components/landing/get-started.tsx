import { Link } from '@tanstack/react-router';
import { Terminal } from 'lucide-react';
import { useState } from 'react';
import project from 'virtual:project-data';

import { repositoryUrl } from '@/lib/guides';
import { site } from '@/lib/site';

import { CopyBlock } from './copy-command';
import { CreateWalkthrough } from './create-walkthrough';

import type { Desktop } from './explorer';

function Requirements({ windows }: { readonly windows: boolean }) {
	return windows ? (
		<>
			<p>
				WinUI 3, C++/WinRT and Hermes power Debug and Release builds. Fast Refresh, the dev menu and the error sheet
				work in Debug.
			</p>
			<p>
				Use Windows 10 version 2004 or later on x64{project.windowsDesktop ? ' or Windows 11 on ARM64' : ''}, Windows
				App Runtime 2.7.2 or later in the 2.x series and the{' '}
				<a className="textlink" href={repositoryUrl + '/tree/main/packages/nitro-ui-windows#readme'}>
					Windows toolchain
				</a>
				.
			</p>
			{project.windowsDesktop ? (
				<>
					<p>
						On ARM64, run <code>bun install --cpu="*"</code> in the app to include the Hermes compilers.
					</p>
					<p>
						Add the matching version of <code>nitro-ui-desktop</code> for{' '}
						<Link className="textlink" params={{ _splat: 'desktop-apis' }} to="/docs/$">
							windows, menus, tray icons and dialogs
						</Link>
						. AppKit controls require macOS.
					</p>
				</>
			) : (
				<p>
					This release supports <code>nitro-ui-desktop</code> on macOS only.
				</p>
			)}
			<div className="setup-links">
				<a href={repositoryUrl + '/blob/main/packages/nitro-ui-windows/PARITY.md'}>Feature matrix ↗</a>
				<a href={repositoryUrl + '/tree/main/apps/windows-example'}>Example app ↗</a>
				<a href={site.npm.windows}>npm ↗</a>
			</div>
		</>
	) : (
		<>
			<p>
				Render native AppKit views on macOS {project.minimumMacOS} or later. The CLI can sign, notarize and package your
				Release build as a <code>.dmg</code>.
			</p>
			<p>
				Install Xcode 27 or newer and{' '}
				<a className="textlink" href="https://bun.com/docs/installation">
					Bun
				</a>
				. The first build compiles Hermes and can take several minutes.
			</p>
			<div className="setup-links">
				<Link params={{ _splat: 'getting-started' }} to="/docs/$">
					Setup guide →
				</Link>
				<Link params={{ _splat: 'parity' }} to="/docs/$">
					Feature matrix →
				</Link>
				<Link params={{ _splat: 'agent-driven-testing' }} to="/docs/$">
					Agent testing →
				</Link>
			</div>
		</>
	);
}

export function GetStarted({
	desktop,
	onDesktop,
}: {
	readonly desktop: Desktop;
	readonly onDesktop: (desktop: Desktop) => void;
}) {
	const windows = desktop === 'win';
	const [create, setCreate] = useState(false);
	return (
		<section aria-labelledby="start-title" className="wrap block" id="start">
			<div className="head">
				<div>
					<p className="eyebrow">Get started</p>
					<h2 id="start-title">Add a desktop target</h2>
				</div>
				<p>
					Create an app or use your NitroUI {project.nitroUiVersion} project. Both targets share your <code>src/</code>{' '}
					and leave <code>ios/</code> and <code>android/</code> untouched.{' '}
					<Link className="textlink" params={{ _splat: 'macos-only-code' }} to="/docs/$">
						Sharing code →
					</Link>
				</p>
			</div>
			<div className="setup-grid" id="status">
				<div className="requirements">
					<div aria-label="Setup platform" className="targets" role="group">
						<button aria-pressed={!windows} onClick={() => onDesktop('mac')} type="button">
							macOS <span className="state live">Stable</span>
						</button>
						<button aria-pressed={windows} onClick={() => onDesktop('win')} type="button">
							Windows{' '}
							<span className={project.windowsDesktop ? 'state live' : 'state beta'}>{project.windowsStatus}</span>
						</button>
					</div>
					<Requirements windows={windows} />
					{!windows && create ? <CreateWalkthrough /> : null}
				</div>
				<div className="shell">
					<div className="shell-bar">
						<Terminal aria-hidden="true" size={17} />
						{windows ? 'PowerShell' : 'Terminal'}
						{windows && !project.windowsDesktop ? (
							<span>Existing app</span>
						) : (
							<div aria-label="Project" role="group">
								<button aria-pressed={!create} onClick={() => setCreate(false)} type="button">
									Existing app
								</button>
								<button aria-pressed={create} onClick={() => setCreate(true)} type="button">
									New app
								</button>
							</div>
						)}
					</div>
					{windows ? (
						<div key={create && project.windowsDesktop ? 'win-create' : 'win-init'}>
							{create && project.windowsDesktop ? (
								<>
									<p>Create an app and check the toolchain</p>
									<CopyBlock
										code={'bunx nitro-ui-windows create MyApp\ncd MyApp\nbunx nitro-ui-windows doctor'}
										label="Copy Windows create and doctor commands"
									/>
								</>
							) : (
								<>
									<p>Install and check the toolchain</p>
									<CopyBlock
										code={'bun add nitro-ui-windows\nbunx nitro-ui-windows doctor'}
										label="Copy Windows install and doctor commands"
									/>
									<p>Resolve any issues before initializing</p>
									<CopyBlock code="bunx nitro-ui-windows init" label="Copy Windows init command" />
								</>
							)}
							<p>
								Start the server, then press <kbd>d</kbd> to build and launch
							</p>
							<CopyBlock code="bun run windows:start" label="Copy Windows start command" />
						</div>
					) : (
						<div key={create ? 'create' : 'init'}>
							<p>{create ? 'Create a NitroUI app' : 'Install and initialize macOS'}</p>
							<CopyBlock
								code={
									create
										? 'bunx nitro-ui-macos create MyApp\ncd MyApp'
										: 'bun add nitro-ui-macos\nbunx nitro-ui-macos init'
								}
								label={create ? 'Copy create commands' : 'Copy macOS setup commands'}
							/>
							<p>Start the dev server</p>
							<CopyBlock code="bun run macos:start" label="Copy macOS start command" />
							<p>Build and launch in a second terminal{create ? ' from MyApp/' : ''}</p>
							<CopyBlock code="bun run macos" label="Copy macOS launch command" />
						</div>
					)}
				</div>
			</div>
		</section>
	);
}
