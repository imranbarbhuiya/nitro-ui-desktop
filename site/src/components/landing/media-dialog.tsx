import { useRef } from 'react';

import type { ReactNode } from 'react';

/**
 * A button that opens `children` in a modal dialog, with a Close button. A video inside starts when the dialog
 * opens and stops when it closes, so closing it never leaves one playing unseen.
 */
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
	const open = async () => {
		dialog.current?.showModal();
		try {
			await dialog.current?.querySelector('video')?.play();
		} catch {
			// Autoplay refused: the controls are there to start it.
		}
	};
	return (
		<>
			<button aria-haspopup="dialog" className={triggerClassName} onClick={open} type="button">
				{trigger}
			</button>
			<dialog
				aria-label={label}
				onClick={(event) => {
					// A click on the backdrop lands on the dialog element itself.
					if (event.target === event.currentTarget) event.currentTarget.close();
				}}
				onClose={(event) => event.currentTarget.querySelector('video')?.pause()}
				ref={dialog}
			>
				<form className="dlg-bar" method="dialog">
					<button type="submit">Close</button>
				</form>
				{children}
			</dialog>
		</>
	);
}
