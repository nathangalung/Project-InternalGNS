import type { StepValue } from "@/lib/format"
import type { QuotationDetail, QuotationEditLock, QuotationHeaderInput } from "@/types/api"
import { toApiSteps } from "./discount"
import { validityInput } from "./wizard"

// One user holds each part.

export const HEADER_PART = "header"

export function linePart(lineId: number): string {
  return `line:${lineId}`
}

// Excludes the caller's own claims.
export type LockOwners = {
  lines: Record<number, string>
  header?: string
}

export function lockOwners(locks: QuotationEditLock[], meId: number | undefined): LockOwners {
  const owners: LockOwners = { lines: {} }
  for (const l of locks) {
    if (l.userId === meId) continue
    if (l.part === HEADER_PART) {
      owners.header = l.userName
      continue
    }
    const id = Number(l.part.slice("line:".length))
    if (l.part.startsWith("line:") && Number.isInteger(id)) owners.lines[id] = l.userName
  }
  return owners
}

// Expired claims send no notice.
export function nextExpiry(
  locks: QuotationEditLock[],
  meId: number | undefined,
): number | undefined {
  let next: number | undefined
  for (const l of locks) {
    if (l.userId === meId) continue
    const at = Date.parse(l.expiresAt)
    if (Number.isFinite(at) && (next === undefined || at < next)) next = at
  }
  return next
}

// Header fields the wizard edits.
export type HeaderFields = {
  discountPct: number
  // Stacked steps, else null
  discountSteps: StepValue[] | null
  shippingAddress: string
  shippingTime: string
  shippingCost: string
  jatuhTempo: string
  berlakuSampai: string
  clientRefNo: string
  ppnEnabled: boolean
  shippingPpn: boolean
}

// Replaces every header field on save.
export function headerInput(d: QuotationDetail, h: HeaderFields): QuotationHeaderInput {
  const shipDays = Number(h.shippingTime)
  const terms = h.jatuhTempo.trim()
  return {
    clientRefNo: h.clientRefNo.trim() || undefined,
    vesselName: d.vesselName ?? undefined,
    notes: d.notes ?? undefined,
    paymentTerms: terms ? `${terms} days` : undefined,
    validityDays: validityInput(h.berlakuSampai),
    discountPct: String(h.discountPct),
    discountSteps: toApiSteps(h.discountSteps),
    shippingAddress: h.shippingAddress || undefined,
    shippingDays: Number.isFinite(shipDays) && shipDays > 0 ? shipDays : undefined,
    shippingCost: h.shippingCost || undefined,
    ppnEnabled: h.ppnEnabled,
    shippingPpn: h.shippingPpn,
  }
}

// contactId only set on a new pick.
export type DraftSave = {
  holdsHeader: boolean
  contactId?: number
  acquireHeader: () => Promise<boolean>
  releaseHeader: () => Promise<void>
  saveHeader: () => Promise<unknown>
  saveContact: (contactId: number) => Promise<unknown>
}

// Frees claims taken here on refusal.
export async function saveDraft(s: DraftSave): Promise<boolean> {
  const claim = s.contactId !== undefined && !s.holdsHeader
  if (claim && !(await s.acquireHeader())) return false
  try {
    if (s.holdsHeader) await s.saveHeader()
    if (s.contactId !== undefined) await s.saveContact(s.contactId)
  } catch {
    if (claim) void s.releaseHeader()
    return false
  }
  return true
}
