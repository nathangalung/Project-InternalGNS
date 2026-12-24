import {
  keepPreviousData,
  type QueryClient,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { profitKey } from "@/features/profit/hooks"
import { stockKeys } from "@/features/stock/api"
import { queryKeys } from "@/lib/query-keys"
import type { PurchaseInput, PurchaseStatusInput } from "@/types/api"
import * as purchasesApi from "./api"
import { purchaseKeys } from "./api"

// Reads a cost write moves.
export function invalidatePurchasing(qc: QueryClient): Promise<void> {
  return Promise.all(
    [
      purchaseKeys.all,
      stockKeys.all,
      profitKey,
      queryKeys.purchaseOrders.all,
      queryKeys.items.all,
    ].map((queryKey) => qc.invalidateQueries({ queryKey })),
  ).then(() => undefined)
}

export function usePurchases(params: purchasesApi.PurchaseParams) {
  return useQuery({
    queryKey: purchaseKeys.list(params),
    queryFn: () => purchasesApi.list(params),
    placeholderData: keepPreviousData,
  })
}

export function usePurchase(id: number | undefined) {
  return useQuery({
    queryKey: purchaseKeys.detail(id ?? 0),
    queryFn: id ? () => purchasesApi.get(id) : skipToken,
    throwOnError: false,
  })
}

// Riwayat, failure stays in section.
export function usePurchaseHistory(id: number) {
  return useQuery({
    queryKey: purchaseKeys.history(id),
    queryFn: () => purchasesApi.history(id),
    throwOnError: false,
  })
}

// Perlu Dibeli rows, null skips.
export function useNeeds(params: purchasesApi.NeedParams | null) {
  return useQuery({
    queryKey: purchaseKeys.needs(params ?? {}),
    queryFn: params ? () => purchasesApi.needs(params) : skipToken,
    placeholderData: keepPreviousData,
    throwOnError: false,
  })
}

// One PO's purchase state.
export function usePoCoverage(poId: number | undefined) {
  return useQuery({
    queryKey: purchaseKeys.byPo(poId ?? 0),
    queryFn: poId ? () => purchasesApi.byPo(poId) : skipToken,
    throwOnError: false,
  })
}

type SaveArgs = { input: PurchaseInput } & ({ id?: undefined } | { id: number; rowVersion: number })

// Failures show in the form.
export function useSavePurchase() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (args: SaveArgs) =>
      args.id === undefined
        ? purchasesApi.create(args.input)
        : purchasesApi.update(args.id, args.input, args.rowVersion),
    onSuccess: () => invalidatePurchasing(qc),
  })
}

export function useChangePurchaseStatus() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (args: { id: number; rowVersion: number; input: PurchaseStatusInput }) =>
      purchasesApi.changeStatus(args.id, args.input, args.rowVersion),
    onSuccess: () => invalidatePurchasing(qc),
  })
}

export function useMoveToStock() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (args: { id: number; lineId: number; qty: string; rowVersion: number }) =>
      purchasesApi.moveToStock(args.id, args.lineId, { qty: args.qty }, args.rowVersion),
    onSuccess: () => invalidatePurchasing(qc),
  })
}
