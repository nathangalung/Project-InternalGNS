import { useQuery } from "@tanstack/react-query"
import { useCallback, useSyncExternalStore } from "react"
import * as auth from "@/features/auth/api"
import { queryClient } from "@/lib/query-client"
import { queryKeys } from "@/lib/query-keys"
import { endSession, isSignedIn, signIn, signOut, subscribeSession } from "@/lib/session"

export function useAuth() {
  const isAuthenticated = useSyncExternalStore(subscribeSession, isSignedIn, () => false)

  const login = useCallback((token: string) => signIn(token), [])

  // Clear locally now, revoke after refresh.
  const logout = useCallback(() => {
    void signOut()
  }, [])

  return { isAuthenticated, login, logout }
}

// Local sign-out, server untouched.
export function clearAuthState(): void {
  endSession()
}

// Session end drops the previous user's cache.
subscribeSession(() => {
  if (!isSignedIn()) queryClient.clear()
})

export function useMe() {
  return useQuery({
    queryKey: queryKeys.auth.me(),
    queryFn: auth.me,
    staleTime: 5 * 60 * 1000,
    enabled: isSignedIn(),
  })
}
