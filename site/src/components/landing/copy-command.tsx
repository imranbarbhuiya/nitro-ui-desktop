import { useState } from 'react';

/** A Copy button that copies `text` and says whether it worked. */
export function CopyButton({ text, label }: { readonly text: string; readonly label: string }) {
	const [state, setState] = useState('Copy');
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(text);
			setState('Copied');
		} catch {
			setState('Copy failed');
		}
		setTimeout(() => setState('Copy'), 1_600);
	};
	return (
		<button
			aria-label={state === 'Copy' ? label : state}
			className="copy"
			data-state={state === 'Copied' ? 'copied' : undefined}
			onClick={copy}
			type="button"
		>
			{state}
		</button>
	);
}

export function CopyCommand({ command }: { readonly command: string }) {
	return (
		<div className="cmd">
			<span aria-hidden="true" className="prompt">
				$
			</span>
			<span className="text">{command}</span>
			<CopyButton label={`Copy ${command}`} text={command} />
		</div>
	);
}

/** A shell snippet with a Copy button in its corner. */
export function CopyBlock({ code, label }: { readonly code: string; readonly label: string }) {
	return (
		<div className="copyable">
			<pre className="code">
				<code>{code}</code>
			</pre>
			<CopyButton label={label} text={code} />
		</div>
	);
}
