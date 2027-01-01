import { toNum } from "@/lib/format"
import { moneyFromStored } from "@/lib/money-input"
import type { PayableRow, PurchaseTaxInput } from "@/types/api"
import { toSen } from "./bills"

export type TaxForm = { ppnAmount: string; taxInvoiceNo: string; taxInvoiceDate: string }

export type TaxErrors = Partial<Record<keyof TaxForm, string>>

export function taxForm(
  p: Pick<PayableRow, "ppnAmount" | "taxInvoiceNo" | "taxInvoiceDate">,
): TaxForm {
  return {
    ppnAmount: toNum(p.ppnAmount) > 0 ? moneyFromStored(p.ppnAmount) : "",
    taxInvoiceNo: p.taxInvoiceNo ?? "",
    taxInvoiceDate: p.taxInvoiceDate ?? "",
  }
}

// Mirrors fn_purchase_set_tax.
export function taxErrors(form: TaxForm, today: string): TaxErrors {
  const hasNo = form.taxInvoiceNo.trim() !== ""
  if (hasNo !== (form.taxInvoiceDate !== "")) {
    return { taxInvoiceNo: "Isi nomor dan tanggal faktur pajak, atau kosongkan keduanya." }
  }
  if (form.taxInvoiceDate > today) {
    return { taxInvoiceDate: "Tanggal faktur pajak tidak boleh setelah hari ini." }
  }
  if (hasNo && toSen(form.ppnAmount) === 0) return { ppnAmount: "Isi PPN sesuai faktur pajaknya." }
  return {}
}

export function taxInput(form: TaxForm): PurchaseTaxInput {
  return {
    ppnAmount: form.ppnAmount || "0",
    taxInvoiceNo: form.taxInvoiceNo.trim() || undefined,
    taxInvoiceDate: form.taxInvoiceDate || undefined,
  }
}
