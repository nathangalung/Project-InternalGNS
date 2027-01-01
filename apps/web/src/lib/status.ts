import { TONE } from "@/lib/badge-tone"
import type { InvoiceBackendRow, InvoiceBackendStatus, QuotationStatus } from "@/types/api"

// Mirrors quotations.Statuses, in server order.
export const QUOTATION_STATUSES = [
  "draft",
  "sent",
  "revision",
  "accepted",
  "rejected",
  "cancelled",
] as const satisfies readonly QuotationStatus[]

const LABEL = {
  draft: "Draf",
  sent: "Dikirim",
  revision: "Revisi",
  accepted: "Disetujui",
  rejected: "Ditolak",
  cancelled: "Dibatalkan",
} as const satisfies Record<QuotationStatus, string>

export type QuotationStatusLabel = (typeof LABEL)[QuotationStatus]

const STATUS_BY_LABEL = Object.fromEntries(QUOTATION_STATUSES.map((s) => [LABEL[s], s])) as Record<
  QuotationStatusLabel,
  QuotationStatus
>

// Every label, canonical order.
export const QUOTATION_STATUS_LABELS: QuotationStatusLabel[] = QUOTATION_STATUSES.map(
  (s) => LABEL[s],
)

export function quotationStatusLabel(s: QuotationStatus): QuotationStatusLabel {
  return LABEL[s]
}

export function quotationStatusFromLabel(label: QuotationStatusLabel): QuotationStatus {
  return STATUS_BY_LABEL[label]
}

// Every text colour clears 4.5:1 contrast.
export const quotationBadge: Record<QuotationStatusLabel, { bg: string; color: string }> = {
  Draf: TONE.amber,
  Dikirim: TONE.blue,
  Revisi: TONE.teal,
  Disetujui: TONE.green,
  Ditolak: TONE.red,
  Dibatalkan: TONE.gray,
}

export const BADGE_ACTIVE = { label: "Aktif", ...TONE.green }
export const BADGE_INACTIVE = { label: "Nonaktif", ...TONE.gray }

// Displayed invoice statuses.
export type InvoiceStatus = "DRAFT" | "SENT" | "PAID" | "OVERDUE"

const INVOICE_DISPLAY: Record<Exclude<InvoiceBackendStatus, "cancelled">, InvoiceStatus> = {
  draft: "DRAFT",
  sent: "SENT",
  paid: "PAID",
  overdue: "OVERDUE",
}

// Terlambat comes from the API, never recomputed.
export function deriveInvoiceStatus(inv: InvoiceBackendRow | null | undefined): InvoiceStatus {
  if (!inv || inv.effectiveStatus === "cancelled") return "DRAFT"
  return INVOICE_DISPLAY[inv.effectiveStatus]
}
