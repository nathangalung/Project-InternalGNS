import { TONE } from "@/lib/badge-tone"
import type { InvoiceStatus } from "@/lib/status"

export type { ChangeInvoiceStatusInput, UpdateInvoiceDatesInput } from "@/types/api"

// Displayed status, cancelled included.
export type InvoiceDisplayStatus = InvoiceStatus | "CANCELLED"

export type InvoiceRow = {
  id: number
  // Absent on a hand typed bill
  quotationId?: number
  companyClientId: number
  invoiceNo: string
  client: string
  createdAt: string // ISO
  dueDate?: string // ISO
  total: string // formatted Rp
  totalNumber: number
  status: InvoiceDisplayStatus
  // A faktur needs PPN
  ppnEnabled: boolean
  // First Coretax export, if any
  coretaxExportedAt?: string
}

export const INVOICE_LABEL: Record<InvoiceDisplayStatus, string> = {
  DRAFT: "Draf",
  SENT: "Dikirim",
  PAID: "Dibayar",
  OVERDUE: "Terlambat",
  CANCELLED: "Dibatalkan",
}

// Text colours meet 4.5:1 contrast.
export const INVOICE_STATUS_STYLE: Record<InvoiceDisplayStatus, { bg: string; color: string }> = {
  DRAFT: TONE.amber,
  SENT: TONE.blue,
  PAID: TONE.green,
  OVERDUE: TONE.red,
  CANCELLED: TONE.gray,
}
