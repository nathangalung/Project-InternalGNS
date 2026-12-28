import { useBlocker } from "@tanstack/react-router"
import { useCallback, useEffect, useRef } from "react"

// Asks before typed input is lost.
export function useUnsavedGuard(dirty: boolean) {
  const on = useRef(dirty)
  useEffect(() => {
    on.current = dirty
  }, [dirty])
  const armed = useCallback(() => on.current, [])
  const blocker = useBlocker({
    // An ended session cannot stay.
    shouldBlockFn: ({ current, next }) =>
      armed() && next.pathname !== current.pathname && next.pathname !== "/login",
    enableBeforeUnload: armed,
    withResolver: true,
  })
  // A save leaves without asking.
  const release = useCallback(() => {
    on.current = false
  }, [])
  return { blocker, release }
}
