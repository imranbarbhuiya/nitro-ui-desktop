import { Link } from '@tanstack/react-router';
import project from 'virtual:project-data';

import { CopyBlock } from './copy-command';
import { CreateWalkthrough } from './create-walkthrough';

export function GetStarted() {
	return (
		<section aria-labelledby="start-title" className="wrap block" id="start">
			<div className="head">
				<div>
					<p className="eyebrow">Get started</p>
					<h2 id="start-title">Start in three steps</h2>
				</div>
				<p>
					You need macOS with Xcode 27 or newer, and{' '}
					<a className="textlink" href="https://bun.com/docs/installation">
						Bun
					</a>
					, which runs NitroUI's CLI and dev server.
				</p>
			</div>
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
						Add the macOS target to a NitroUI {project.nitroUiVersion} app. <code>init</code> adds a <code>macos/</code>{' '}
						folder and scripts; nothing in <code>ios/</code> or <code>android/</code> changes.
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
		</section>
	);
}
