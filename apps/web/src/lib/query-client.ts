import { QueryClient } from "@tanstack/react-query"
import { ApiError } from "@/lib/api-client"

// Retry once, never a 4xx.
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status < 500) return false
  return failureCount < 1
}

export type LookupOptions = { throwOnError?: false }

// Keeps unsaved form input off the boundary.
export const INLINE_LOOKUP = { throwOnError: false } as const satisfies LookupOptions

// Undefined key would override the default.
export function lookupThrow({ throwOnError }: LookupOptions): LookupOptions {
  return throwOnError === false ? { throwOnError } : {}
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      retry: shouldRetry,
      refetchOnWindowFocus: false,
      // Only network errors and 5xx throw.
      throwOnError: (error) => !(error instanceof ApiError) || error.status >= 500,
    },
    mutations: {
      retry: 0,
    },
  },
})
