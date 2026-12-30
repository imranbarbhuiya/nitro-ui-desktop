import { useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * A ref to the value of the latest committed render, for native callbacks that are registered once. The React Compiler
 * only optimizes a component that lists the ref in its dependency arrays.
 */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value)
  useLayoutEffect(() => {
    ref.current = value
  })
  return ref
}
