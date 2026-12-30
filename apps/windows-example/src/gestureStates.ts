import { GestureRecognizerState } from 'nitro-ui-renderer'

/** The recognizer states by the names the self-test looks for. */
export const stateNames: Record<GestureRecognizerState, string> = {
  [GestureRecognizerState.Possible]: 'possible',
  [GestureRecognizerState.Began]: 'began',
  [GestureRecognizerState.Changed]: 'changed',
  [GestureRecognizerState.Ended]: 'ended',
  [GestureRecognizerState.Cancelled]: 'cancelled',
  [GestureRecognizerState.Failed]: 'failed',
}

/** One of the probe's comma-separated state lists with `state` added. */
export function withState(list: string, state: GestureRecognizerState): string {
  return list === '' ? stateNames[state] : `${list},${stateNames[state]}`
}
