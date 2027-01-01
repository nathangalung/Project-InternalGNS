import { formatRupiah, toNum } from "@/lib/format"
import { moneyFromStored } from "@/lib/money-input"
import type { InvoicePaymentInput, PurchasePaymentInput } from "@/types/api"
import { type Bill, fromSen, toSen } from "./bills"

export type PaymentForm = {
  accountId: number | null
  entryDate: string
  amount: string
  pphAmount: string
  pphDocNo: string
  note: string
}

export type PaymentErrors = Partial<
  Record<Exclude<keyof PaymentForm, "note"> | "proof" | "note", string>
>

export function paymentForm(bill: Bill, today: string): PaymentForm {
  return {
    accountId: null,
    entryDate: today,
    amount: moneyFromStored(fromSen(Math.abs(toSen(bill.due)))),
    pphAmount: "",
    pphDocNo: "",
    note: "",
  }
}

// PPh typed lowers an untouched amount.
export function withPph(form: PaymentForm, bill: Bill, pphAmount: string): PaymentForm {
  const rest = (pph: string) => toSen(bill.due) - toSen(pph)
  const next = { ...form, pphAmount }
  if (toSen(form.amount) !== rest(form.pphAmount) || rest(pphAmount) < 0) return next
  return { ...next, amount: moneyFromStored(fromSen(rest(pphAmount))) }
}

// Left after this payment.
export function leftAfter(form: PaymentForm, bill: Bill): number {
  return (Math.abs(toSen(bill.due)) - toSen(form.amount) - toSen(form.pphAmount)) / 100
}

// Mirrors fn_invoice_pay and fn_purchase_pay.
export function paymentErrors(
  form: PaymentForm,
  bill: Bill,
  today: string,
  proof: { required: boolean; file?: File },
): PaymentErrors {
  const out: PaymentErrors = {}
  if (!form.entryDate) out.entryDate = "Tanggal pembayaran wajib diisi."
  else if (form.entryDate > today) {
    out.entryDate = "Tanggal pembayaran tidak boleh setelah hari ini."
  } else if (bill.side === "receivables" && bill.since && form.entryDate < bill.since) {
    out.entryDate = "Tanggal pembayaran tidak boleh sebelum tanggal invoice."
  }
  // PPh alone may settle the rest.
  if (toSen(form.amount) + toSen(form.pphAmount) <= 0) out.amount = "Jumlah harus lebih dari 0."
  else if (leftAfter(form, bill) < 0) {
    const most = formatRupiah(Math.abs(toNum(bill.due)))
    out.amount =
      toNum(bill.due) < 0
        ? `Jumlah melebihi uang yang harus dikembalikan ${bill.side === "payables" ? "vendor" : "ke klien"} ${most}.`
        : `Jumlah melebihi sisa ${most}.`
  }
  if (form.pphDocNo.trim() && toSen(form.pphAmount) === 0) {
    out.pphAmount = "Isi jumlah PPh yang dipotong untuk bukti potong ini."
  }
  if (proof.required && !proof.file) {
    out.proof = "Lampirkan bukti pembayaran untuk mencatat pembayaran invoice."
  }
  return out
}

// Money out when the client is refunded.
export function invoicePayment(
  form: PaymentForm,
  bill: Pick<Bill, "due">,
  proofKey?: string,
): InvoicePaymentInput {
  return {
    direction: toNum(bill.due) < 0 ? "out" : undefined,
    accountId: form.accountId ?? undefined,
    entryDate: form.entryDate,
    amount: form.amount || "0",
    pphAmount: form.pphAmount || undefined,
    pphDocNo: form.pphDocNo.trim() || undefined,
    paymentProofKey: proofKey,
    note: form.note.trim() || undefined,
  }
}

// Money back when overpaid.
export function purchasePayment(form: PaymentForm, bill: Bill): PurchasePaymentInput {
  return {
    accountId: form.accountId ?? undefined,
    entryDate: form.entryDate,
    direction: toNum(bill.due) < 0 ? "in" : "out",
    amount: form.amount,
    note: form.note.trim() || undefined,
  }
}
