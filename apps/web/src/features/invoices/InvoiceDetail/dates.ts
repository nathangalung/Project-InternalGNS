import type { InvoiceBackendRow, InvoiceBackendStatus } from "@/types/api"

// Filed invoices keep their dates.
export function datesLocked(status: InvoiceBackendStatus): boolean {
  return status === "paid" || status === "cancelled"
}

// DATE columns, first 10 characters.
export function toInputDate(iso: string | undefined): string {
  if (!iso) return ""
  const day = iso.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : ""
}

// Midnight WIB keeps the calendar day.
export function toApiDate(day: string): string {
  return `${day}T00:00:00+07:00`
}

// Client-side date checks.
export function datesProblem(invoiceDate: string, dueDate: string): string | null {
  if (!invoiceDate) return "Tanggal invoice wajib diisi."
  if (!dueDate) return "Tanggal jatuh tempo wajib diisi."
  if (dueDate < invoiceDate) return "Tanggal jatuh tempo tidak boleh sebelum tanggal invoice."
  return null
}

// Changed fields only.
export function datesPatch(
  inv: Pick<InvoiceBackendRow, "invoiceDate" | "dueDate">,
  invoiceDate: string,
  dueDate: string,
): { invoiceDate?: string; dueDate?: string } {
  const out: { invoiceDate?: string; dueDate?: string } = {}
  if (invoiceDate !== toInputDate(inv.invoiceDate)) out.invoiceDate = toApiDate(invoiceDate)
  if (dueDate !== toInputDate(inv.dueDate)) out.dueDate = toApiDate(dueDate)
  return out
}
