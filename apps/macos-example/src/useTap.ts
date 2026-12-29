import { useMemo, useRef } from 'react'
import { TapGestureRecognizer } from 'nitro-ui-renderer'

/** A tap gesture that stays the same across renders and calls the latest `onTap`. */
export function useTap(onTap: () => void): TapGestureRecognizer[] {
  const latest = useRef(onTap)
  latest.current = onTap
  return useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      latest.current()
    }
    return [gesture]
  }, [])
}
