import type { OpeningInvoiceInput } from "@/types/api"
import { toSen } from "./bills"

export type OpeningInvoiceForm = {
  clientId: string
  invoiceNo: string
  invoiceDate: string
  dueDate: string
  total: string
}

export type OpeningInvoiceErrors = Partial<Record<keyof OpeningInvoiceForm, string>>

export const OPENING_INVOICE_FORM: OpeningInvoiceForm = {
  clientId: "",
  invoiceNo: "",
  invoiceDate: "",
  dueDate: "",
  total: "",
}

// Mirrors fn_opening_invoice_create.
export function openingInvoiceErrors(
  form: OpeningInvoiceForm,
  today: string,
): OpeningInvoiceErrors {
  const out: OpeningInvoiceErrors = {}
  if (!form.clientId) out.clientId = "Pilih klien."
  if (!form.invoiceNo.trim()) out.invoiceNo = "Nomor invoice wajib diisi."
  if (!form.invoiceDate) out.invoiceDate = "Tanggal invoice wajib diisi."
  else if (form.invoiceDate > today) {
    out.invoiceDate = "Tanggal invoice tidak boleh setelah hari ini."
  }
  if (form.dueDate && form.dueDate < form.invoiceDate) {
    out.dueDate = "Jatuh tempo tidak boleh sebelum tanggal invoice."
  }
  if (toSen(form.total) <= 0) out.total = "Total tagihan harus lebih dari 0."
  return out
}

export function openingInvoiceInput(form: OpeningInvoiceForm): OpeningInvoiceInput {
  return {
    clientId: Number(form.clientId),
    invoiceNo: form.invoiceNo.trim(),
    invoiceDate: form.invoiceDate,
    dueDate: form.dueDate || undefined,
    total: form.total,
  }
}
