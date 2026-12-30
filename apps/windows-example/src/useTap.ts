import { useMemo } from 'react'
import { TapGestureRecognizer } from 'nitro-ui-renderer'

/** A tap recognizer that calls `onTap`, made again when `onTap` changes. */
export function useTap(onTap: () => void) {
  return useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = onTap
    return [gesture]
  }, [onTap])
}
