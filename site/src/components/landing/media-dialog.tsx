import { useRef } from 'react';

import type { ReactNode } from 'react';

/** A button that opens `children` in a modal dialog, with a Close button. */
export function MediaDialog({
	label,
	trigger,
	triggerClassName,
	children,
}: {
	readonly label: string;
	readonly trigger: ReactNode;
	readonly triggerClassName?: string;
	readonly children: ReactNode;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	return (
		<>
			<button
				aria-haspopup="dialog"
				className={triggerClassName}
				onClick={() => dialog.current?.showModal()}
				type="button"
			>
				{trigger}
			</button>
			<dialog aria-label={label} ref={dialog}>
				<form className="dlg-bar" method="dialog">
					<button type="submit">Close</button>
				</form>
				{children}
			</dialog>
		</>
	);
}
