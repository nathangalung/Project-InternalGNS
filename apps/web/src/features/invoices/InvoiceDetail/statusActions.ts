import { deriveInvoiceStatus } from "@/lib/status"
import type { InvoiceBackendRow, InvoiceBackendStatus, InvoiceTransition } from "@/types/api"
import type { InvoiceDisplayStatus } from "../types"

// Badge status, cancelled kept visible.
export function invoiceDisplayStatus(inv: InvoiceBackendRow): InvoiceDisplayStatus {
  if (inv.status === "cancelled") return "CANCELLED"
  return deriveInvoiceStatus(inv)
}

export type InvoiceActionKind = "send" | "cancel"

export type InvoiceAction = {
  kind: InvoiceActionKind
  label: string
  requiresNote: boolean
}

// Paid follows Pembayaran, Terlambat is derived.
const ACTION_BY_TARGET: Partial<
  Record<InvoiceBackendStatus, { kind: InvoiceActionKind; label: string }>
> = {
  sent: { kind: "send", label: "Tandai Dikirim" },
  cancelled: { kind: "cancel", label: "Batalkan Invoice" },
}

const ACTION_ORDER: InvoiceActionKind[] = ["send", "cancel"]

// Server transitions to buttons.
export function invoiceActions(transitions: InvoiceTransition[] | undefined): InvoiceAction[] {
  const out: InvoiceAction[] = []
  for (const t of transitions ?? []) {
    const action = ACTION_BY_TARGET[t.to]
    if (!action || out.some((a) => a.kind === action.kind)) continue
    out.push({ ...action, requiresNote: t.requiresNote })
  }
  return out.sort((a, b) => ACTION_ORDER.indexOf(a.kind) - ACTION_ORDER.indexOf(b.kind))
}
