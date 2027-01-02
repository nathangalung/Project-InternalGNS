import { apiRequest, downloadXlsx } from "@/lib/api-client"
import { addDays } from "@/lib/date-range"
import type {
  DashboardBills,
  DashboardFindings,
  DashboardMetric,
  DashboardRankingRow,
  DashboardRankingSubject,
  DashboardSummary,
  DashboardTask,
  DashboardTimeseriesPoint,
} from "@/types/api"
import type { Period } from "./period"

// Work waiting now, by role.
export function tasks(): Promise<DashboardTask[]> {
  return apiRequest<DashboardTask[]>({ path: "/dashboard/tasks" })
}

// Clients and products to follow up.
export function findings(): Promise<DashboardFindings> {
  return apiRequest<DashboardFindings>({ path: "/dashboard/findings" })
}

// Largest open bills, by role.
export function bills(): Promise<DashboardBills> {
  return apiRequest<DashboardBills>({ path: "/dashboard/bills" })
}

export function summary({ from, to }: Period): Promise<DashboardSummary> {
  return apiRequest<DashboardSummary>({ path: `/dashboard/summary?from=${from}&to=${to}` })
}

// Top 5 beside the span before.
export function rankings(
  subject: DashboardRankingSubject,
  sort: string,
  period: Period,
  before: Period,
): Promise<DashboardRankingRow[]> {
  const params = new URLSearchParams({
    subject,
    sort,
    ...period,
    prevFrom: before.from,
    prevTo: before.to,
  })
  return apiRequest<DashboardRankingRow[]>({ path: `/dashboard/rankings?${params}` })
}

// Summary XLSX of the period.
export function exportXlsx({ from, to }: Period): Promise<void> {
  return downloadXlsx(
    `/dashboard/export.xlsx?from=${from}&to=${to}`,
    `dashboard-export-${from}_${addDays(to, -1)}.xlsx`,
  )
}

export function timeseries(
  metric: DashboardMetric,
  { from, to }: Period,
  interval: "month" | "day",
): Promise<DashboardTimeseriesPoint[]> {
  const params = new URLSearchParams({ metric, from, to, interval })
  return apiRequest<DashboardTimeseriesPoint[]>({ path: `/dashboard/timeseries?${params}` })
}
