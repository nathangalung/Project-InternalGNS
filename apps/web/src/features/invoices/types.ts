import type { InvoiceStatus } from "@/lib/status"

export type { ChangeInvoiceStatusInput, UpdateInvoiceDatesInput } from "@/types/api"

// Displayed status, cancelled included.
export type InvoiceDisplayStatus = InvoiceStatus | "DIBATALKAN"

export type InvoiceRow = {
  id: number
  // Absent on a hand typed bill
  quotationId?: number
  companyClientId: number
  invoiceNo: string
  client: string
  createdAt: string // ISO
  dueDate: string // ISO
  total: string // formatted Rp
  totalNumber: number
  status: InvoiceDisplayStatus
  // A faktur needs PPN
  ppnEnabled: boolean
  // First Coretax export, if any
  coretaxExportedAt?: string
}

export const INVOICE_LABEL: Record<InvoiceDisplayStatus, string> = {
  DRAF: "Draf",
  DIKIRIM: "Dikirim",
  DIBAYAR: "Dibayar",
  TERLAMBAT: "Terlambat",
  DIBATALKAN: "Dibatalkan",
}

// Text colours meet 4.5:1 contrast.
export const INVOICE_STATUS_STYLE: Record<InvoiceDisplayStatus, { bg: string; color: string }> = {
  DRAF: { bg: "#FEF3C7", color: "#92400E" },
  DIKIRIM: { bg: "#DBEAFE", color: "#1D4ED8" },
  DIBAYAR: { bg: "#D1FAE5", color: "#047857" },
  TERLAMBAT: { bg: "#FEE2E2", color: "#B91C1C" },
  DIBATALKAN: { bg: "#F1F5F9", color: "#475569" },
}
