import { CalloutContainer, CalloutDescription, CalloutTitle } from 'fumadocs-ui/components/callout';
import { Info, Lightbulb, MessageSquareWarning, OctagonAlert, TriangleAlert } from 'lucide-react';

import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** GitHub's five alerts, with the names it gives them. */
const kinds: Partial<Record<string, { label: string; icon: LucideIcon }>> = {
	note: { label: 'Note', icon: Info },
	tip: { label: 'Tip', icon: Lightbulb },
	important: { label: 'Important', icon: MessageSquareWarning },
	warning: { label: 'Warning', icon: TriangleAlert },
	caution: { label: 'Caution', icon: OctagonAlert },
};

/** A GitHub alert in a guide (`> [!NOTE]`), drawn as a Fumadocs callout. `alerts` in `vite/rehype-docs.ts` makes them. */
export function Alert({ type, children }: { readonly type: string; readonly children: ReactNode }) {
	const kind = kinds[type] ?? kinds.note!;
	const Icon = kind.icon;
	return (
		<CalloutContainer
			className={`nd-alert nd-alert-${type}`}
			icon={<Icon aria-hidden className="nd-alert-icon" />}
			role="note"
			// The callout sets its colour inline; this points it at the alert's own.
			style={{ '--callout-color': 'var(--nd-alert)' }}
		>
			<CalloutTitle className="nd-alert-title">{kind.label}</CalloutTitle>
			<CalloutDescription className="nd-alert-body">{children}</CalloutDescription>
		</CalloutContainer>
	);
}
