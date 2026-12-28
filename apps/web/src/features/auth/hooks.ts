import { useQuery } from "@tanstack/react-query"
import { useCallback, useSyncExternalStore } from "react"
import * as auth from "@/features/auth/api"
import { queryClient } from "@/lib/query-client"
import { queryKeys } from "@/lib/query-keys"
import {
  endSession,
  isExpired,
  isSignedIn,
  sessionOwner,
  signIn,
  signOut,
  subscribeSession,
} from "@/lib/session"

export function useAuth() {
  const isAuthenticated = useSyncExternalStore(subscribeSession, isSignedIn, () => false)

  const expired = useSyncExternalStore(subscribeSession, isExpired, () => false)
  // Null once signed out for good.
  const owner = useSyncExternalStore(subscribeSession, sessionOwner, () => null)

  const login = useCallback((token: string) => signIn(token), [])

  // Clear locally now, revoke after refresh.
  const logout = useCallback(() => {
    void signOut()
  }, [])

  return { isAuthenticated, expired, owner, login, logout }
}

// Local sign-out, server untouched.
export function clearAuthState(): void {
  endSession()
}

// Signing out or another user drops the cache.
let cacheOwner: string | null = null
subscribeSession(() => {
  const owner = sessionOwner()
  if (owner === null || (cacheOwner !== null && owner !== cacheOwner)) queryClient.clear()
  cacheOwner = owner
})

export function useMe() {
  return useQuery({
    queryKey: queryKeys.auth.me(),
    queryFn: auth.me,
    staleTime: 5 * 60 * 1000,
    enabled: isSignedIn(),
  })
}
