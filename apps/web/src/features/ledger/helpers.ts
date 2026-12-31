import { formatDate, formatRupiah, toNum } from "@/lib/format"
import type { ListSort } from "@/lib/list-search"
import { moneyFromStored } from "@/lib/money-input"
import type {
  BankAccountInput,
  BankAccountRow,
  BillState,
  InvoicePaymentInput,
  OpeningInvoiceInput,
  PayableRow,
  PaymentRow,
  PurchasePaymentInput,
  PurchaseTaxInput,
  TaxKind,
} from "@/types/api"
import type { BillParams, BillSide, BillSort } from "./api"
import type { BillFilterValues, BillStateFilter } from "./list-search"

export const STATE_LABEL: Record<BillState, string> = {
  unpaid: "Belum Dibayar",
  partial: "Dibayar Sebagian",
  paid: "Lunas",
  over: "Lebih Bayar",
}

export const STATE_BADGE: Record<BillState, { bg: string; color: string }> = {
  unpaid: { bg: "#FEE2E2", color: "#991B1B" },
  partial: { bg: "#FEF3C7", color: "#92400E" },
  paid: { bg: "#DCFCE7", color: "#166534" },
  over: { bg: "#DBEAFE", color: "#1E40AF" },
}

// A paid invoice leaves Piutang.
export const STATE_CHIPS: Record<BillSide, readonly { value: BillStateFilter; label: string }[]> = {
  receivables: [
    { value: "open", label: "Semua" },
    { value: "unpaid", label: STATE_LABEL.unpaid },
    { value: "partial", label: STATE_LABEL.partial },
    { value: "over", label: STATE_LABEL.over },
  ],
  payables: [
    { value: "open", label: "Belum Selesai" },
    { value: "unpaid", label: STATE_LABEL.unpaid },
    { value: "partial", label: STATE_LABEL.partial },
    { value: "over", label: STATE_LABEL.over },
    { value: "paid", label: STATE_LABEL.paid },
    { value: "all", label: "Semua" },
  ],
}

export const TAX_LABEL: Record<TaxKind, string> = {
  output: "PPN Keluaran",
  input: "PPN Masukan",
  withheld: "PPh Dipotong Klien",
}

// List state to API params.
export function billParams(
  q: string,
  f: BillFilterValues,
  sort: ListSort<BillSort> | null,
  page: { limit: number; offset: number },
): BillParams {
  return {
    q: q || undefined,
    state: f.state === "all" ? undefined : f.state === "open" ? "unpaid,partial,over" : f.state,
    late: f.late ? 1 : undefined,
    sortBy: sort?.key,
    sortDir: sort?.dir,
    ...page,
  }
}

export function lateText(daysLate: number): string {
  return daysLate > 0 ? `Terlambat ${daysLate} hari` : ""
}

// Whole sen, exact sums.
const sen = (v: string | number | null | undefined) => Math.round(toNum(v) * 100)
const fromSen = (n: number) => (n / 100).toFixed(2)

// Still owed, null total when cancelled.
export function remaining(
  side: BillSide,
  total: string | null,
  payments: readonly PaymentRow[],
): string {
  // PPh went to the state, not us.
  const withheld = total !== null
  const inward = side === "receivables" ? 1 : -1
  const paid = payments.reduce(
    (sum, p) =>
      sum +
      (p.direction === "in" ? inward : -inward) * sen(p.amount) +
      (withheld ? sen(p.pphAmount) : 0),
    0,
  )
  return fromSen(sen(total) - paid)
}

// One invoice or nota to pay.
export type Bill = {
  side: BillSide
  id: number
  no: string
  party: string
  // Below zero, money must go back
  due: string
  rowVersion: number
  // Earliest payment day
  since?: string
}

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
    amount: moneyFromStored(fromSen(Math.abs(sen(bill.due)))),
    pphAmount: "",
    pphDocNo: "",
    note: "",
  }
}

// PPh typed lowers an untouched amount.
export function withPph(form: PaymentForm, bill: Bill, pphAmount: string): PaymentForm {
  const rest = (pph: string) => sen(bill.due) - sen(pph)
  const next = { ...form, pphAmount }
  if (sen(form.amount) !== rest(form.pphAmount) || rest(pphAmount) < 0) return next
  return { ...next, amount: moneyFromStored(fromSen(rest(pphAmount))) }
}

// Left after this payment.
export function leftAfter(form: PaymentForm, bill: Bill): number {
  return (Math.abs(sen(bill.due)) - sen(form.amount) - sen(form.pphAmount)) / 100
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
  if (sen(form.amount) + sen(form.pphAmount) <= 0) out.amount = "Jumlah harus lebih dari 0."
  else if (leftAfter(form, bill) < 0) {
    const most = formatRupiah(Math.abs(toNum(bill.due)))
    out.amount =
      toNum(bill.due) < 0
        ? `Jumlah melebihi uang yang harus dikembalikan ${bill.side === "payables" ? "vendor" : "ke klien"} ${most}.`
        : `Jumlah melebihi sisa ${most}.`
  }
  if (form.pphDocNo.trim() && sen(form.pphAmount) === 0) {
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

export type OpeningForm = {
  clientId: string
  invoiceNo: string
  invoiceDate: string
  dueDate: string
  total: string
}

export type OpeningErrors = Partial<Record<keyof OpeningForm, string>>

export const OPENING_FORM: OpeningForm = {
  clientId: "",
  invoiceNo: "",
  invoiceDate: "",
  dueDate: "",
  total: "",
}

// Mirrors fn_opening_invoice_create.
export function openingErrors(form: OpeningForm, today: string): OpeningErrors {
  const out: OpeningErrors = {}
  if (!form.clientId) out.clientId = "Pilih klien."
  if (!form.invoiceNo.trim()) out.invoiceNo = "Nomor invoice wajib diisi."
  if (!form.invoiceDate) out.invoiceDate = "Tanggal invoice wajib diisi."
  else if (form.invoiceDate > today) {
    out.invoiceDate = "Tanggal invoice tidak boleh setelah hari ini."
  }
  if (form.dueDate && form.dueDate < form.invoiceDate) {
    out.dueDate = "Jatuh tempo tidak boleh sebelum tanggal invoice."
  }
  if (sen(form.total) <= 0) out.total = "Total tagihan harus lebih dari 0."
  return out
}

export function openingInput(form: OpeningForm): OpeningInvoiceInput {
  return {
    clientId: Number(form.clientId),
    invoiceNo: form.invoiceNo.trim(),
    invoiceDate: form.invoiceDate,
    dueDate: form.dueDate || undefined,
    total: form.total,
  }
}

export type TaxForm = { ppnAmount: string; fakturNo: string; fakturDate: string }

export type TaxErrors = Partial<Record<keyof TaxForm, string>>

export function taxForm(p: Pick<PayableRow, "ppnAmount" | "fakturNo" | "fakturDate">): TaxForm {
  return {
    ppnAmount: toNum(p.ppnAmount) > 0 ? moneyFromStored(p.ppnAmount) : "",
    fakturNo: p.fakturNo ?? "",
    fakturDate: p.fakturDate ?? "",
  }
}

// Mirrors fn_purchase_set_tax.
export function taxErrors(form: TaxForm, today: string): TaxErrors {
  const hasNo = form.fakturNo.trim() !== ""
  if (hasNo !== (form.fakturDate !== "")) {
    return { fakturNo: "Isi nomor dan tanggal faktur pajak, atau kosongkan keduanya." }
  }
  if (form.fakturDate > today) {
    return { fakturDate: "Tanggal faktur pajak tidak boleh setelah hari ini." }
  }
  if (hasNo && sen(form.ppnAmount) === 0) return { ppnAmount: "Isi PPN sesuai faktur pajaknya." }
  return {}
}

export function taxInput(form: TaxForm): PurchaseTaxInput {
  return {
    ppnAmount: form.ppnAmount || "0",
    fakturNo: form.fakturNo.trim() || undefined,
    fakturDate: form.fakturDate || undefined,
  }
}

export type AccountForm = {
  name: string
  accountNo: string
  openingBalance: string
  openingDate: string
  isActive: boolean
}

export type AccountErrors = Partial<Record<keyof AccountForm, string>>

export function accountForm(row: BankAccountRow | undefined, today: string): AccountForm {
  if (!row) {
    return { name: "", accountNo: "", openingBalance: "", openingDate: today, isActive: true }
  }
  return {
    name: row.name,
    accountNo: row.accountNo ?? "",
    openingBalance: moneyFromStored(row.openingBalance),
    openingDate: row.openingDate,
    isActive: row.isActive,
  }
}

export function accountErrors(form: AccountForm): AccountErrors {
  const out: AccountErrors = {}
  if (!form.name.trim()) out.name = "Nama rekening wajib diisi."
  if (!form.openingDate) out.openingDate = "Tanggal saldo awal wajib diisi."
  else if (form.openingDate < "2000") out.openingDate = "Tanggal terlalu lama. Cek tahunnya."
  return out
}

export function accountInput(form: AccountForm): BankAccountInput {
  return {
    name: form.name.trim(),
    accountNo: form.accountNo.trim() || undefined,
    openingBalance: form.openingBalance || "0",
    openingDate: form.openingDate,
    isActive: form.isActive,
  }
}

// Entries before opening day never count.
export function beforeOpening(account: BankAccountRow | undefined, date: string): string {
  if (!account || !date || date >= account.openingDate) return ""
  return `Saldo ${account.name} dihitung mulai ${formatDate(account.openingDate)}, jadi catatan tanggal ini tidak mengubah saldonya.`
}

// First and last day of a month.
export function monthRange(today: string): { from: string; to: string } {
  const [y, m] = today.split("-").map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const month = today.slice(0, 7)
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` }
}
