import { PreviewNameContext, PreviewThumbContext } from './frame';
import {
	ColorWellPreview,
	ComboBoxPreview,
	DatePickerPreview,
	PopUpButtonPreview,
	SearchFieldPreview,
} from './pickers';
import { ButtonPreview, CheckboxPreview, RadioGroupPreview, SegmentedControlPreview, SwitchPreview } from './selection';
import { ProgressIndicatorPreview, SliderPreview, StepperPreview } from './values';
import { SourceListPreview, WindowToolbarPreview } from './window';

import { DocsLink } from '../docs-link';

import type { GalleryItem } from '@/lib/control-gallery';
import type { ComponentType } from 'react';

/** A drawn, editable preview for each control guide, keyed by the guide's file name. */
export const controlPreviews: Partial<Record<string, ComponentType>> = {
	button: ButtonPreview,
	'segmented-control': SegmentedControlPreview,
	switch: SwitchPreview,
	checkbox: CheckboxPreview,
	'radio-group': RadioGroupPreview,
	slider: SliderPreview,
	stepper: StepperPreview,
	'progress-indicator': ProgressIndicatorPreview,
	'pop-up-button': PopUpButtonPreview,
	'combo-box': ComboBoxPreview,
	'search-field': SearchFieldPreview,
	'date-picker': DatePickerPreview,
	'color-well': ColorWellPreview,
	'source-list': SourceListPreview,
	'window-toolbar': WindowToolbarPreview,
};

export function ControlPreview({ name }: { readonly name: string }) {
	const Preview = controlPreviews[name];
	if (!Preview) throw new Error(`no preview for the control guide ${name}`);
	return (
		<PreviewNameContext value={name}>
			<Preview />
		</PreviewNameContext>
	);
}

/**
 * The controls as cards, each with its drawing, in place of the table in the controls overview. `items` is the
 * table's rows as JSON, from `controlGallery` in `vite/rehype-docs.ts`.
 */
export function ControlGallery({ items }: { readonly items: string }) {
	const controls = JSON.parse(items) as GalleryItem[];
	return (
		<ul className="cg not-prose">
			{controls.map((control) => {
				const Preview = controlPreviews[control.href.split('/').at(-1) ?? ''];
				return (
					<li key={control.href}>
						<DocsLink className="cg-card" href={control.href}>
							{Preview ? (
								<PreviewThumbContext value>
									<Preview />
								</PreviewThumbContext>
							) : null}
							<span className="cg-text">
								<code className="cg-name">{control.name}</code>
								<span className="cg-use">{control.use}</span>
								<span className="cg-class">
									{control.appKit.map((part, index) =>
										part.code ? <code key={index}>{part.text}</code> : <span key={index}>{part.text}</span>,
									)}
								</span>
							</span>
						</DocsLink>
					</li>
				);
			})}
		</ul>
	);
}
