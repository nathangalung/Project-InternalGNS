import { ApiError } from "@/lib/api-client"

// Browser errors are English, so fallback.
export function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    // Server faults speak English.
    if (err.status >= 500) return fallback
    const msg = err.message?.trim()
    if (msg && msg.length > 0) return msg
    return fallback
  }
  if (err instanceof TypeError || err instanceof SyntaxError) return fallback
  if (err instanceof Error) {
    const msg = err.message?.trim()
    if (msg && msg.length > 0) return msg
  }
  return fallback
}

// A 400 or 404 means not found.
export function isMissing(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 400 || err.status === 404)
}

// Stable server tag, never detail text.
export function problemCode(err: unknown): string | undefined {
  return err instanceof ApiError ? err.body?.code : undefined
}

export const VERSION_CONFLICT_CODE = "version_conflict"

// Stale If-Match: reload and repeat edit.
export function isVersionConflict(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && problemCode(err) === VERSION_CONFLICT_CODE
}
