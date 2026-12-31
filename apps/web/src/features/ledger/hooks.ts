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
import { ApiError } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"
import { uploadWithFreshKey } from "@/lib/storage-upload"
import { validateAsset } from "@/lib/upload-validation"
import type { BankAccountInput, OpeningInvoiceInput, PurchaseTaxInput } from "@/types/api"
import * as ledgerApi from "./api"
import { ledgerKeys } from "./api"
import { type Bill, invoicePayment, type PaymentForm, purchasePayment } from "./helpers"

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

// A refusal means stale figures.
function useMoneyWrite<A>(mutationFn: (args: A) => Promise<void>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: () => invalidateMoney(qc),
    onError: (err) => (err instanceof ApiError ? invalidateMoney(qc) : undefined),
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

export function useCreateOpening() {
  return useMoneyWrite((input: OpeningInvoiceInput) => ledgerApi.createOpening(input))
}

export function useDeleteOpening() {
  return useMoneyWrite((id: number) => ledgerApi.deleteOpening(id))
}

export function useSetPurchaseTax() {
  return useMoneyWrite((args: { id: number; input: PurchaseTaxInput; rowVersion: number }) =>
    ledgerApi.setPurchaseTax(args.id, args.input, args.rowVersion),
  )
}

export function useSetPaymentSlip(invoiceId: number) {
  return useMoneyWrite((args: { id: number; pphDocNo?: string; rowVersion: number }) =>
    ledgerApi.setPaymentSlip(invoiceId, args.id, { pphDocNo: args.pphDocNo }, args.rowVersion),
  )
}

export function useTaxRecap(params: ledgerApi.TaxParams) {
  return useQuery({
    queryKey: ledgerKeys.tax(params),
    queryFn: () => ledgerApi.taxRecap(params),
    placeholderData: keepPreviousData,
  })
}
