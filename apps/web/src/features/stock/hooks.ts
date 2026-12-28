import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { invalidatePurchasing, refreshRefused } from "@/features/purchases/hooks"
import { isVersionConflict } from "@/lib/errors"
import type { StockAdjustInput, StockOpeningInput, StockTakeInput } from "@/types/api"
import * as stockApi from "./api"
import { stockKeys } from "./api"

export function useStockList(params: stockApi.StockParams) {
  return useQuery({
    queryKey: stockKeys.list(params),
    queryFn: () => stockApi.list(params),
    placeholderData: keepPreviousData,
  })
}

export function useStockSummary(params: stockApi.StockParams) {
  return useQuery({
    queryKey: stockKeys.summary(params),
    queryFn: () => stockApi.summary(params),
    placeholderData: keepPreviousData,
    throwOnError: false,
  })
}

export function useStockBalance(itemId: number, unitId: number) {
  return useQuery({
    queryKey: stockKeys.balance(itemId, unitId),
    queryFn: () => stockApi.balance(itemId, unitId),
    throwOnError: false,
  })
}

export function useStockMovements(itemId: number, unitId: number, page: stockApi.PageParams) {
  return useQuery({
    queryKey: stockKeys.movements(itemId, unitId, page),
    queryFn: () => stockApi.movements(itemId, unitId, page),
    placeholderData: keepPreviousData,
  })
}

// Failures show in the dialog.
export function useStockOpening() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: StockOpeningInput) => stockApi.opening(input),
    onSuccess: () => invalidatePurchasing(qc),
  })
}

export function useStockAdjust() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: StockAdjustInput) => stockApi.adjust(input),
    onSuccess: () => invalidatePurchasing(qc),
    // Stale count, reload balances
    onError: (err) => (isVersionConflict(err) ? invalidatePurchasing(qc) : undefined),
  })
}

export function useStockTake() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: StockTakeInput) => stockApi.take(input),
    onSuccess: () => invalidatePurchasing(qc),
    onError: (err) => refreshRefused(qc, err),
  })
}
