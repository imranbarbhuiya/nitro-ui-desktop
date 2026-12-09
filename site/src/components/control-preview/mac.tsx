import {
	ArrowUpDown,
	Check,
	ChevronLeft,
	ChevronRight,
	FileText,
	Hand,
	Inbox,
	Info,
	LayoutGrid,
	Link,
	List,
	Mail,
	Map as MapIcon,
	MapPin,
	PanelLeft,
	Pin,
	Search,
	SquarePen,
	Star,
	Trash2,
} from 'lucide-react';
import { useEffect, useRef } from 'react';

import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** Stand-ins for the SF Symbols the guides use, which only exist on Apple platforms. */
const symbols: Partial<Record<string, LucideIcon>> = {
	'square.and.pencil': SquarePen,
	trash: Trash2,
	star: Star,
	pin: Pin,
	'list.bullet': List,
	'square.grid.2x2': LayoutGrid,
	map: MapIcon,
	tray: Inbox,
	mappin: MapPin,
	'sidebar.leading': PanelLeft,
	magnifyingglass: Search,
	'hand.draw': Hand,
	link: Link,
	envelope: Mail,
	'doc.richtext': FileText,
	'info.circle': Info,
	'arrow.up.arrow.down': ArrowUpDown,
	'chevron.left': ChevronLeft,
	'chevron.right': ChevronRight,
	checkmark: Check,
};

export function SfSymbol({ name, className }: { readonly name: string; readonly className?: string }) {
	const Icon = symbols[name];
	if (!Icon) throw new Error(`no stand-in for the SF Symbol ${name}`);
	return <Icon aria-hidden className={cx('mac-symbol', className)} strokeWidth={1.75} />;
}

export function cx(...names: (string | false | undefined | null)[]) {
	return names.filter(Boolean).join(' ');
}

export interface MenuEntry {
	id: string;
	label: string;
	symbolName?: string;
	disabled?: boolean;
	isSeparator?: boolean;
}

/** Calls `onClose` on a click outside the element's parent (the control that opened it) or on Escape. */
function useDismiss(onClose: () => void) {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const onPointer = (event: PointerEvent) => {
			if (!ref.current?.parentElement?.contains(event.target as Node)) onClose();
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === 'Escape') onClose();
		};
		document.addEventListener('pointerdown', onPointer);
		document.addEventListener('keydown', onKey);
		return () => {
			document.removeEventListener('pointerdown', onPointer);
			document.removeEventListener('keydown', onKey);
		};
	}, [onClose]);
	return ref;
}

/** A drawn AppKit popover under the control that opened it. */
export function MacPopover({ onClose, children }: { readonly onClose: () => void; readonly children: ReactNode }) {
	const ref = useDismiss(onClose);
	return (
		<div className="mac-popover" ref={ref} role="dialog">
			{children}
		</div>
	);
}

/** A drawn AppKit menu, closed by a click outside it or Escape. */
export function MacMenu({
	items,
	checkedId,
	onChoose,
	onClose,
}: {
	readonly items: MenuEntry[];
	readonly checkedId?: string;
	readonly onChoose: (id: string, index: number) => void;
	readonly onClose: () => void;
}) {
	const ref = useDismiss(onClose);

	useEffect(() => {
		ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
	}, [ref]);

	return (
		<div className="mac-menu" ref={ref} role="menu">
			{items.map((item, index) =>
				item.isSeparator ? (
					<div className="mac-menu-sep" key={item.id} role="separator" />
				) : (
					<button
						aria-disabled={item.disabled}
						className="mac-menu-item"
						key={item.id}
						onClick={() => {
							if (item.disabled) return;
							onChoose(item.id, index);
							onClose();
						}}
						role="menuitem"
						type="button"
					>
						<span className="mac-menu-check">{item.id === checkedId ? <SfSymbol name="checkmark" /> : null}</span>
						{item.symbolName ? <SfSymbol name={item.symbolName} /> : null}
						{item.label}
					</button>
				),
			)}
		</div>
	);
}
