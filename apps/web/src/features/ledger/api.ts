import { apiList, apiRequest, buildQuery, downloadXlsx, type PaginatedList } from "@/lib/api-client"
import type {
  BankAccountInput,
  BankAccountRow,
  BillAging,
  InvoicePaymentInput,
  OpeningInvoiceInput,
  PayableRow,
  PaymentRow,
  PurchasePaymentInput,
  PurchaseReturnRow,
  PurchaseTaxInput,
  ReceivableRow,
  ReturnNoteInput,
  TaxRecap,
  WithholdingSlipInput,
} from "@/types/api"

export type BillSide = "receivables" | "payables"

export type BillSort = "no" | "party" | "date" | "due" | "total" | "amount" | "state"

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
  returns: (id: number) => ["ledger", "payables", "returns", id] as const,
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
export async function createOpeningInvoice(input: OpeningInvoiceInput): Promise<void> {
  await apiRequest({ path: "/receivables", method: "POST", body: input })
}

export async function deleteOpeningInvoice(id: number): Promise<void> {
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

export async function setWithholdingSlip(
  invoiceId: number,
  paymentId: number,
  input: WithholdingSlipInput,
  rowVersion: number,
): Promise<void> {
  await apiRequest({
    path: `/receivables/${invoiceId}/payments/${paymentId}/withholding-slip`,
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

export async function purchaseReturns(id: number): Promise<PurchaseReturnRow[]> {
  return apiRequest<PurchaseReturnRow[]>({ path: `/payables/${id}/returns` })
}

export async function setReturnNote(
  id: number,
  poId: number,
  input: ReturnNoteInput,
  rowVersion: number,
): Promise<void> {
  await apiRequest({
    path: `/payables/${id}/returns/${poId}/note`,
    method: "PUT",
    body: input,
    headers: ifMatch(rowVersion),
  })
}

export async function taxRecap(params: TaxParams): Promise<TaxRecap> {
  return apiRequest<TaxRecap>({ path: withQuery("/tax-recap", params) })
}

export function exportTax(params: TaxParams): Promise<void> {
  return downloadXlsx(withQuery("/tax-recap/export.xlsx", params), "tax-recap-export.xlsx")
}
