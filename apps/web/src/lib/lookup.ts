type LookupQuery = { isError: boolean; isFetching: boolean; refetch: () => unknown }

// Spreads into LoadError.
export type LookupFailure = { onRetry: () => void; retrying: boolean }

// Shown inline so edits are not lost.
export function lookupFailure(...queries: LookupQuery[]): LookupFailure | null {
  const failed = queries.filter((q) => q.isError)
  if (failed.length === 0) return null
  return {
    onRetry: () => {
      for (const q of failed) void q.refetch()
    },
    retrying: failed.some((q) => q.isFetching),
  }
}
