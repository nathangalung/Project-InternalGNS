import { TONE } from "@/lib/badge-tone"
import { formatRupiah } from "@/lib/format"
import type { InvoiceBackendStatus, PoTransition } from "@/types/api"
import type { PoStatus } from "../types"

// PO status -> Indonesian label.
export const PO_LABEL: Record<PoStatus, string> = {
  PENDING: "Pending",
  UPLOADED: "PO Diunggah",
  ON_PROGRESS: "Dalam Progres",
  DELIVERED: "Dikirim",
  CANCELLED: "Dibatalkan",
}

// Badge colours, text at 4.5:1+.
export const PO_STATUS_BADGE: Record<PoStatus, { bg: string; color: string }> = {
  PENDING: TONE.amber,
  UPLOADED: TONE.blue,
  ON_PROGRESS: TONE.teal,
  DELIVERED: TONE.green,
  CANCELLED: TONE.red,
}

// Server display order.
export const PO_STATUS_ORDER: PoStatus[] = [
  "PENDING",
  "UPLOADED",
  "ON_PROGRESS",
  "DELIVERED",
  "CANCELLED",
]

// What Dikirim sets off.
export function deliveredEffect(products: { unitPrice: number }[], shipping: number): string {
  const made = "Invoice langsung dibuat dari data PO ini."
  return shipping > 0 && products.some((p) => p.unitPrice > 0)
    ? `${made} Biaya pengiriman ${formatRupiah(shipping)} tidak ikut ditagih di invoice itu.`
    : made
}

// Filed invoice freezes number, date.
export function isInvoiceFiled(status: InvoiceBackendStatus | undefined): boolean {
  return status === "sent" || status === "paid" || status === "overdue"
}

// The gated move offered next
export function nextGatedMove(
  status: PoStatus,
  transitions: PoTransition[] | undefined,
): PoTransition | undefined {
  const to = status === "UPLOADED" ? "ON_PROGRESS" : status === "ON_PROGRESS" ? "DELIVERED" : null
  return to ? transitions?.find((t) => t.to === to) : undefined
}
