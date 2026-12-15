import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import project from 'virtual:project-data';

import { repositoryUrl } from '@/lib/guides';
import { site } from '@/lib/site';

import { CopyBlock } from './copy-command';
import { CreateWalkthrough } from './create-walkthrough';

export function GetStarted() {
	const [windows, setWindows] = useState(false);
	return (
		<section aria-labelledby="start-title" className="wrap block" id="start">
			<div className="head">
				<div>
					<p className="eyebrow">Get started</p>
					<h2 id="start-title">Choose your desktop</h2>
				</div>
				<p>
					{windows ? (
						<>
							Use Windows 10 version 2004 or later (x64 only), Windows App Runtime 2.7.2 and the{' '}
							<a className="textlink" href={repositoryUrl + '/tree/main/packages/nitro-ui-windows#readme'}>
								Windows toolchain
							</a>
							.
						</>
					) : (
						<>
							You need macOS with Xcode 27 or newer, and{' '}
							<a className="textlink" href="https://bun.com/docs/installation">
								Bun
							</a>
							, which runs NitroUI's CLI and dev server.
						</>
					)}
				</p>
			</div>
			<div aria-label="Setup platform" className="topics" role="group">
				<button aria-pressed={!windows} onClick={() => setWindows(false)} type="button">
					macOS · Stable
				</button>
				<button aria-pressed={windows} onClick={() => setWindows(true)} type="button">
					Windows · Preview
				</button>
			</div>
			{windows ? (
				<>
					<ol className="steps">
						<li>
							<h3>Install the preview</h3>
							<CopyBlock code="bun add nitro-ui-windows" label="Copy Windows install command" />
							<p>Run this in an existing NitroUI {project.nitroUiVersion} app.</p>
						</li>
						<li>
							<h3>Check and initialize</h3>
							<CopyBlock
								code={'bunx nitro-ui-windows doctor\nbunx nitro-ui-windows init'}
								label="Copy Windows setup commands"
							/>
							<p>
								Fix any toolchain issues reported by <code>doctor</code> before running <code>init</code>.
							</p>
						</li>
						<li>
							<h3>Launch the app</h3>
							<CopyBlock code="bun run windows:start" label="Copy Windows start command" />
							<p>
								Press <kbd>d</kbd> to build and launch. Edit with Fast Refresh, the dev menu and the error sheet.
							</p>
						</li>
					</ol>
					<p className="agent">
						Debug and Release builds are available. Explore the{' '}
						<a className="textlink" href={repositoryUrl + '/tree/main/apps/windows-example'}>
							Windows example
						</a>{' '}
						or install the{' '}
						<a className="textlink" href={site.npm.windows}>
							npm package
						</a>
						.
					</p>
				</>
			) : (
				<>
					<ol className="steps">
						<li>
							<h3>Create an app</h3>
							<CopyBlock code={'bunx nitro-ui-macos create MyApp\ncd MyApp'} label="Copy the create commands" />
							<p>
								A NitroUI app with a <code>macos/</code> target, ready to run.
							</p>
							<CreateWalkthrough />
						</li>
						<li>
							<h3>Start the dev server</h3>
							<CopyBlock code="bun run macos:start" label="Copy bun run macos:start" />
							<p>Leave it running. It serves the JavaScript bundle and reloads on save.</p>
						</li>
						<li>
							<h3>Build and launch</h3>
							<CopyBlock code="bun run macos" label="Copy bun run macos" />
							<p>
								Run it in a second terminal. The first build compiles Hermes and takes several minutes; later builds are
								incremental.
							</p>
						</li>
					</ol>
					<div className="alt">
						<div>
							<h3>Already have a NitroUI app?</h3>
							<p>
								Add the macOS target to a NitroUI {project.nitroUiVersion} app. <code>init</code> adds a{' '}
								<code>macos/</code> folder and scripts; nothing in <code>ios/</code> or <code>android/</code> changes.
							</p>
						</div>
						<CopyBlock code={'bun add nitro-ui-macos\nbunx nitro-ui-macos init'} label="Copy the init commands" />
					</div>
					<p className="agent">
						<code>create</code> and <code>init</code> also install an agent skill and add a macOS section to{' '}
						<code>AGENTS.md</code>, so coding agents know how the target works. With{' '}
						<Link className="textlink" params={{ _splat: 'agent-driven-testing' }} to="/docs/$">
							agent-driven testing
						</Link>
						, an agent or an end-to-end test can drive the running app.{' '}
						<Link className="textlink" params={{ _splat: 'getting-started' }} to="/docs/$">
							Read the getting started guide
						</Link>
					</p>
				</>
			)}
		</section>
	);
}
