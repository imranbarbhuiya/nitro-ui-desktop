import { useState } from 'react';

export function CopyCommand({ command }: { readonly command: string }) {
	const [label, setLabel] = useState('Copy');
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(command);
			setLabel('Copied');
		} catch {
			setLabel('Copy failed');
		}
		setTimeout(() => setLabel('Copy'), 1_600);
	};
	return (
		<div className="cmd">
			<span aria-hidden="true" className="prompt">
				$
			</span>
			<span className="text">{command}</span>
			<button aria-label={`Copy ${command}`} onClick={copy} type="button">
				{label}
			</button>
		</div>
	);
}
