import { useRef } from 'react';

import type { ReactNode } from 'react';

/** A button that opens `children` in a modal dialog, with a Close button. */
export function MediaDialog({
	label,
	trigger,
	triggerClassName,
	children,
	onOpen,
	onClose,
}: {
	readonly label: string;
	readonly trigger: ReactNode;
	readonly triggerClassName?: string;
	readonly children: ReactNode;
	readonly onOpen?: (dialog: HTMLDialogElement) => void;
	readonly onClose?: (dialog: HTMLDialogElement) => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	return (
		<>
			<button
				aria-haspopup="dialog"
				className={triggerClassName}
				onClick={() => {
					if (!dialog.current) return;
					dialog.current.showModal();
					onOpen?.(dialog.current);
				}}
				type="button"
			>
				{trigger}
			</button>
			<dialog aria-label={label} onClose={(event) => onClose?.(event.currentTarget)} ref={dialog}>
				<form className="dlg-bar" method="dialog">
					<button type="submit">Close</button>
				</form>
				{children}
			</dialog>
		</>
	);
}
