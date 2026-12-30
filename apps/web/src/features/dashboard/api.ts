import { apiRequest, downloadXlsx } from "@/lib/api-client"
import type {
  DashboardMetric,
  DashboardSummary,
  DashboardTask,
  DashboardTimeseriesPoint,
} from "@/types/api"

// Work waiting now, by role.
export function tasks(): Promise<DashboardTask[]> {
  return apiRequest<DashboardTask[]>({ path: "/dashboard/tasks" })
}

// No bounds means all time.
export async function summary(from?: string, to?: string): Promise<DashboardSummary> {
  const params = new URLSearchParams()
  if (from) params.set("from", from)
  if (to) params.set("to", to)
  const qs = params.toString()
  return apiRequest<DashboardSummary>({ path: `/dashboard/summary${qs ? `?${qs}` : ""}` })
}

// Summary XLSX, optionally scoped to one year.
export function exportXlsx(year?: number): Promise<void> {
  const qs = year ? `?year=${year}` : ""
  const name = year ? `dashboard-export-${year}.xlsx` : "dashboard-export.xlsx"
  return downloadXlsx(`/dashboard/export.xlsx${qs}`, name)
}

export async function timeseries(
  metric: DashboardMetric,
  from?: string,
  to?: string,
  interval?: "month" | "day",
): Promise<DashboardTimeseriesPoint[]> {
  const params = new URLSearchParams({ metric })
  if (from) params.set("from", from)
  if (to) params.set("to", to)
  if (interval) params.set("interval", interval)
  return apiRequest<DashboardTimeseriesPoint[]>({
    path: `/dashboard/timeseries?${params.toString()}`,
  })
}
