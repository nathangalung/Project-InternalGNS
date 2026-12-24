import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query"
import * as profitApi from "./api"

// Purchase and stock writes invalidate.
export const profitKey = ["profit"] as const

export function usePoProfit(poId: number, enabled: boolean) {
  return useQuery({
    queryKey: [...profitKey, "po", poId],
    queryFn: enabled ? () => profitApi.poProfit(poId) : skipToken,
    throwOnError: false,
  })
}

export function useProfitReport(params: profitApi.ProfitParams) {
  return useQuery({
    queryKey: [...profitKey, "report", params],
    queryFn: () => profitApi.report(params),
    placeholderData: keepPreviousData,
  })
}

export function useProfitSummary(params: profitApi.ProfitParams) {
  return useQuery({
    queryKey: [...profitKey, "summary", params],
    queryFn: () => profitApi.summary(params),
  })
}
