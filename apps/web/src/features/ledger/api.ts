import {
  apiList,
  apiRequest,
  buildQuery,
  downloadXlsx,
  fetchObjectUrl,
  type PaginatedList,
} from "@/lib/api-client"
import type {
  BankAccountInput,
  BankAccountRow,
  BillAging,
  InvoicePaymentInput,
  OpeningInvoiceInput,
  PayableRow,
  PaymentRow,
  PaymentSlipInput,
  PresignDownload,
  PurchasePaymentInput,
  PurchaseTaxInput,
  ReceivableRow,
  TaxRecap,
} from "@/types/api"

export type BillSide = "receivables" | "payables"

export type BillSort = "due" | "no" | "amount"

export type BillParams = {
  q?: string
  // Comma separated states
  state?: string
  late?: 1
  sortBy?: BillSort
  sortDir?: "asc" | "desc"
  limit?: number
  offset?: number
}

export type TaxParams = { dateFrom?: string; dateTo?: string }

export const ledgerKeys = {
  all: ["ledger"] as const,
  accounts: () => ["ledger", "accounts"] as const,
  list: (side: BillSide, params: BillParams) => ["ledger", side, "list", params] as const,
  aging: (side: BillSide) => ["ledger", side, "aging"] as const,
  payments: (side: BillSide, id: number) => ["ledger", side, "payments", id] as const,
  tax: (params: TaxParams) => ["ledger", "tax", params] as const,
}

function withQuery(path: string, params: BillParams | TaxParams): string {
  const qs = buildQuery(params)
  return qs ? `${path}?${qs}` : path
}

const ifMatch = (rowVersion: number) => ({ "If-Match": String(rowVersion) })

export async function accounts(): Promise<BankAccountRow[]> {
  return apiRequest<BankAccountRow[]>({ path: "/bank-accounts" })
}

export async function createAccount(input: BankAccountInput): Promise<void> {
  await apiRequest({ path: "/bank-accounts", method: "POST", body: input })
}

export async function updateAccount(
  id: number,
  input: BankAccountInput,
  rowVersion: number,
): Promise<void> {
  await apiRequest({
    path: `/bank-accounts/${id}`,
    method: "PUT",
    body: input,
    headers: ifMatch(rowVersion),
  })
}

export async function receivables(params: BillParams = {}): Promise<PaginatedList<ReceivableRow>> {
  return apiList<ReceivableRow>({ path: withQuery("/receivables", params) })
}

export async function payables(params: BillParams = {}): Promise<PaginatedList<PayableRow>> {
  return apiList<PayableRow>({ path: withQuery("/payables", params) })
}

export async function aging(side: BillSide): Promise<BillAging> {
  return apiRequest<BillAging>({ path: `/${side}/summary` })
}

export async function payments(side: BillSide, id: number): Promise<PaymentRow[]> {
  return apiRequest<PaymentRow[]>({ path: `/${side}/${id}/payments` })
}

// An invoice from before this system.
export async function createOpening(input: OpeningInvoiceInput): Promise<void> {
  await apiRequest({ path: "/receivables", method: "POST", body: input })
}

export async function deleteOpening(id: number): Promise<void> {
  await apiRequest({ path: `/receivables/${id}`, method: "DELETE" })
}

export async function payInvoice(
  id: number,
  input: InvoicePaymentInput,
  rowVersion: number,
): Promise<void> {
  await apiRequest({
    path: `/receivables/${id}/payments`,
    method: "POST",
    body: input,
    headers: ifMatch(rowVersion),
  })
}

export async function setPaymentSlip(
  invoiceId: number,
  paymentId: number,
  input: PaymentSlipInput,
  rowVersion: number,
): Promise<void> {
  await apiRequest({
    path: `/receivables/${invoiceId}/payments/${paymentId}/slip`,
    method: "PUT",
    body: input,
    headers: ifMatch(rowVersion),
  })
}

export async function payPurchase(
  id: number,
  input: PurchasePaymentInput,
  rowVersion: number,
): Promise<void> {
  await apiRequest({
    path: `/payables/${id}/payments`,
    method: "POST",
    body: input,
    headers: ifMatch(rowVersion),
  })
}

export async function setPurchaseTax(
  id: number,
  input: PurchaseTaxInput,
  rowVersion: number,
): Promise<void> {
  await apiRequest({
    path: `/payables/${id}/tax`,
    method: "PUT",
    body: input,
    headers: ifMatch(rowVersion),
  })
}

// Opens a payment's proof in a tab.
export async function openProof(entryId: number): Promise<void> {
  const { downloadUrl } = await apiRequest<PresignDownload>({
    path: `/cash-entries/${entryId}/proof/download-url`,
  })
  const url = await fetchObjectUrl(downloadUrl)
  window.open(url, "_blank", "noopener,noreferrer")
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export async function taxRecap(params: TaxParams): Promise<TaxRecap> {
  return apiRequest<TaxRecap>({ path: withQuery("/tax-recap", params) })
}

export function exportTax(params: TaxParams): Promise<void> {
  return downloadXlsx(withQuery("/tax-recap/export.xlsx", params), "rekap-pajak.xlsx")
}
