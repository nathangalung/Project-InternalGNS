import { apiList, apiRequest, buildQuery, downloadXlsx, type PaginatedList } from "@/lib/api-client"
import type { PoProfit, ProfitReportRow, ProfitReportSummary } from "@/types/api"
import type { ProfitLabel, ProfitSort } from "./list-search"

export type ProfitParams = {
  dateFrom?: string
  dateTo?: string
  clientId?: number
  label?: ProfitLabel
  sortBy?: ProfitSort
  sortDir?: "asc" | "desc"
  limit?: number
  offset?: number
}

function query(params: ProfitParams): string {
  const qs = buildQuery(params)
  return qs ? `?${qs}` : ""
}

// A PO's profit, cancelled POs too.
export async function poProfit(poId: number): Promise<PoProfit> {
  return apiRequest<PoProfit>({ path: `/profit/purchase-orders/${poId}` })
}

export async function report(params: ProfitParams = {}): Promise<PaginatedList<ProfitReportRow>> {
  return apiList<ProfitReportRow>({ path: `/profit/report${query(params)}` })
}

// Totals of every matching PO.
export async function summary(params: ProfitParams = {}): Promise<ProfitReportSummary> {
  const { limit: _l, offset: _o, ...filter } = params
  return apiRequest<ProfitReportSummary>({ path: `/profit/report/summary${query(filter)}` })
}

export function exportXlsx(params: ProfitParams = {}): Promise<void> {
  const { limit: _l, offset: _o, ...filter } = params
  return downloadXlsx(`/profit/report/export.xlsx${query(filter)}`, "profit-report-export.xlsx")
}
