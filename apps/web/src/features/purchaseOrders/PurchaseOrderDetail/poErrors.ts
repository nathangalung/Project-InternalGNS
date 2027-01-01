import { ApiError } from "@/lib/api-client"
import { errorMessage, isVersionConflict, problemCode } from "@/lib/errors"
import type { PoCompletenessIssue, PoIncompleteProblem } from "@/types/api"

export const PO_CONFLICT_MESSAGE =
  "Data PO ini baru saja berubah. Tutup lalu buka lagi untuk melihat yang terbaru."

// PO lock refusal code.
export const PO_LOCKED_CODE = "po_locked"

// Locked PO: retrying cannot succeed.
export function isPoLockRefusal(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && problemCode(err) === PO_LOCKED_CODE
}

// A stale dialog opens again.
export function poErrorMessage(err: unknown, fallback: string): string {
  return isVersionConflict(err) ? PO_CONFLICT_MESSAGE : errorMessage(err, fallback)
}

// Readiness gate problem code.
const PO_INCOMPLETE_CODE = "po_incomplete"

// Typed gate gaps, null otherwise.
export function completenessIssues(err: unknown): PoCompletenessIssue[] | null {
  if (!(err instanceof ApiError) || err.status !== 422) return null
  const body: Partial<PoIncompleteProblem> | null = err.body
  if (body?.code !== PO_INCOMPLETE_CODE || !Array.isArray(body.issues)) return null
  return body.issues.length > 0 ? body.issues : null
}
