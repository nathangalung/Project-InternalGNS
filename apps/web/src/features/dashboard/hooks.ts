import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import * as dashboardApi from "@/features/dashboard/api"
import { monthRange, yearRange } from "@/lib/chart"
import { todayInJakarta, yearInJakarta } from "@/lib/date-range"
import { queryKeys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import type { DashboardMetric } from "@/types/api"
import { type DashboardFilterValues, type Period, previousSpan } from "./helpers"

export function useDashboardTasks() {
  return useQuery({
    queryKey: queryKeys.dashboard.tasks,
    queryFn: dashboardApi.tasks,
    throwOnError: false,
  })
}

// This year first, null is all time.
export function useDashboardPeriod() {
  const today = todayInJakarta()
  const thisYear = yearInJakarta()
  const [filters, setFilters] = useState<DashboardFilterValues | null>({
    year: thisYear,
    month: null,
  })
  const year = filters?.year ?? thisYear
  const month = filters?.month ?? null
  const range = month === null ? yearRange(year) : monthRange(year, month)
  const period = filters ? range : null
  const before = filters ? previousSpan(filters, today) : null
  // Bills still get paid until then.
  const settled = today >= range.to
  const { data: summary, isError } = useDashboardSummary(period)
  const { data: previous } = useDashboardSummary(before, before !== null)
  return {
    filters,
    setFilters,
    year,
    month,
    range,
    period,
    before,
    settled,
    summary,
    previous,
    isError,
  }
}

// Errors stay off the route boundary.
export function useDashboardSummary(period: Period | null = null, enabled = true) {
  return useQuery({
    queryKey: queryKeys.dashboard.summary(period?.from, period?.to),
    queryFn: () => dashboardApi.summary(period?.from, period?.to),
    enabled,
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
