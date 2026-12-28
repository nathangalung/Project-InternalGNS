import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import * as dashboardApi from "@/features/dashboard/api"
import { queryKeys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import type { DashboardMetric } from "@/types/api"
import type { Period } from "./helpers"

// Errors stay off the route boundary.
export function useDashboardSummary(period: Period | null = null) {
  return useQuery({
    queryKey: queryKeys.dashboard.summary(period?.from, period?.to),
    queryFn: () => dashboardApi.summary(period?.from, period?.to),
    throwOnError: false,
  })
}

export function useDashboardTimeseries(
  metric: DashboardMetric,
  from?: string,
  to?: string,
  interval?: "month" | "day",
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.dashboard.timeseries(metric, from, to, interval),
    queryFn: () => dashboardApi.timeseries(metric, from, to, interval),
    enabled,
    throwOnError: false,
  })
}

// Fixed Indonesian error toast, cancel stays quiet.
export function useDashboardExport() {
  const [exporting, setExporting] = useState(false)
  const exportXlsx = async (year: number) => {
    setExporting(true)
    try {
      await dashboardApi.exportXlsx(year)
    } catch {
      toast.error("Gagal mengunduh Excel dashboard. Coba lagi.")
    } finally {
      setExporting(false)
    }
  }
  return { exporting, exportXlsx }
}
