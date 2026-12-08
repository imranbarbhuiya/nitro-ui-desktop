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
	return <Preview />;
}
