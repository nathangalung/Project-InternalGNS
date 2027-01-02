import {
  keepPreviousData,
  type QueryClient,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { presignPaymentProofUpload } from "@/features/invoices/api"
import { purchaseKeys } from "@/features/purchases/api"
import { queryKeys } from "@/lib/query-keys"
import { uploadWithFreshKey } from "@/lib/storage-upload"
import { validateAsset } from "@/lib/upload-validation"
import type {
  BankAccountInput,
  OpeningInvoiceInput,
  PurchaseTaxInput,
  ReturnNoteInput,
} from "@/types/api"
import * as ledgerApi from "./api"
import { ledgerKeys } from "./api"
import type { Bill } from "./bills"
import { invoicePayment, type PaymentForm, purchasePayment } from "./paymentForm"

// Every view money moves.
export function invalidateMoney(qc: QueryClient): Promise<unknown> {
  return Promise.all(
    [
      ledgerKeys.all,
      queryKeys.cashEntries.all,
      queryKeys.invoices.all,
      queryKeys.dashboard.all,
      purchaseKeys.all,
    ].map((queryKey) => qc.invalidateQueries({ queryKey })),
  )
}

// Any outcome reloads the figures.
function useMoneyWrite<A>(mutationFn: (args: A) => Promise<void>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn,
    onSettled: () => invalidateMoney(qc),
  })
}

// Forms read it, failure stays inline.
export function useAccounts() {
  return useQuery({
    queryKey: ledgerKeys.accounts(),
    queryFn: ledgerApi.accounts,
    throwOnError: false,
  })
}

export function useSaveAccount() {
  return useMoneyWrite(
    (args: { input: BankAccountInput; id?: number; rowVersion?: number }): Promise<void> =>
      args.id === undefined
        ? ledgerApi.createAccount(args.input)
        : ledgerApi.updateAccount(args.id, args.input, args.rowVersion ?? 0),
  )
}

export function useReceivables(params: ledgerApi.BillParams) {
  return useQuery({
    queryKey: ledgerKeys.list("receivables", params),
    queryFn: () => ledgerApi.receivables(params),
    placeholderData: keepPreviousData,
  })
}

export function usePayables(params: ledgerApi.BillParams) {
  return useQuery({
    queryKey: ledgerKeys.list("payables", params),
    queryFn: () => ledgerApi.payables(params),
    placeholderData: keepPreviousData,
  })
}

export function useAging(side: ledgerApi.BillSide) {
  return useQuery({ queryKey: ledgerKeys.aging(side), queryFn: () => ledgerApi.aging(side) })
}

// A section's payments, disabled skips.
export function usePayments(side: ledgerApi.BillSide, id: number, enabled = true) {
  return useQuery({
    queryKey: ledgerKeys.payments(side, id),
    queryFn: enabled ? () => ledgerApi.payments(side, id) : skipToken,
    throwOnError: false,
  })
}

type PayArgs = { bill: Bill; form: PaymentForm; proof?: File }

// The proof goes up first.
export function usePay() {
  return useMoneyWrite(async ({ bill, form, proof }: PayArgs) => {
    if (bill.side === "payables") {
      return ledgerApi.payPurchase(bill.id, purchasePayment(form, bill), bill.rowVersion)
    }
    let key: string | undefined
    if (proof) {
      validateAsset("paymentProof", proof)
      key = await uploadWithFreshKey(() => presignPaymentProofUpload(bill.id, proof.name), proof)
    }
    return ledgerApi.payInvoice(bill.id, invoicePayment(form, bill, key), bill.rowVersion)
  })
}

export function useCreateOpeningInvoice() {
  return useMoneyWrite((input: OpeningInvoiceInput) => ledgerApi.createOpeningInvoice(input))
}

export function useDeleteOpeningInvoice() {
  return useMoneyWrite((id: number) => ledgerApi.deleteOpeningInvoice(id))
}

export function useSetPurchaseTax() {
  return useMoneyWrite((args: { id: number; input: PurchaseTaxInput; rowVersion: number }) =>
    ledgerApi.setPurchaseTax(args.id, args.input, args.rowVersion),
  )
}

// The dialog shows its own failure.
export function usePurchaseReturns(id: number) {
  return useQuery({
    queryKey: ledgerKeys.returns(id),
    queryFn: () => ledgerApi.purchaseReturns(id),
    throwOnError: false,
    // Reopening always reads again
    gcTime: 0,
  })
}

export function useSetReturnNote() {
  return useMoneyWrite(
    (args: { id: number; poId: number; input: ReturnNoteInput; rowVersion: number }) =>
      ledgerApi.setReturnNote(args.id, args.poId, args.input, args.rowVersion),
  )
}

export function useSetWithholdingSlip(invoiceId: number) {
  return useMoneyWrite((args: { id: number; pphDocNo?: string; rowVersion: number }) =>
    ledgerApi.setWithholdingSlip(invoiceId, args.id, { pphDocNo: args.pphDocNo }, args.rowVersion),
  )
}

export function useTaxRecap(params: ledgerApi.TaxParams) {
  return useQuery({
    queryKey: ledgerKeys.tax(params),
    queryFn: () => ledgerApi.taxRecap(params),
    placeholderData: keepPreviousData,
  })
}
