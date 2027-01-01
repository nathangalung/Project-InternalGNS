import { useQuery } from "@tanstack/react-query"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { useState } from "react"
import * as dashboardApi from "@/features/dashboard/api"
import { buildDailySeries, buildSeries, dayLabels, monthRange, yearRange } from "@/lib/chart"
import { todayInJakarta, yearInJakarta } from "@/lib/date-range"
import { queryKeys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import type { DashboardMetric } from "@/types/api"
import {
  type DashboardFilterValues,
  type Period,
  periodBefore,
  periodLabel,
  previousSpan,
  readPeriod,
  writePeriod,
} from "./period"

export function useDashboardTasks() {
  return useQuery({
    queryKey: queryKeys.dashboard.tasks,
    queryFn: dashboardApi.tasks,
    throwOnError: false,
  })
}

// The URL keeps it for Back.
export function useDashboardPeriod() {
  const today = todayInJakarta()
  const thisYear = yearInJakarta()
  const navigate = useNavigate()
  const filters = readPeriod(useSearch({ strict: false }))
  const setFilters = (next: DashboardFilterValues | null) =>
    void navigate({ to: ".", search: writePeriod(next), replace: true, resetScroll: false })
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

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]

// Paid and delivered profit, dashed.
const DELIVERED_LABEL = "Laba Bersih + PO Dikirim"

// A metric beside its comparison line.
export function useDashboardTrend(
  metric: DashboardMetric,
  label: string,
  year: number,
  month: number | null,
) {
  const interval = month === null ? "month" : "day"
  const range = month === null ? yearRange(year) : monthRange(year, month)
  const profit = metric === "profit"
  const p = profit ? { year, month } : periodBefore(year, month)
  const pRange = p.month === null ? yearRange(p.year) : monthRange(p.year, p.month)
  const now = useDashboardTimeseries(metric, range.from, range.to, interval)
  const other = useDashboardTimeseries(
    profit ? "profit_delivered" : metric,
    pRange.from,
    pRange.to,
    interval,
  )
  const labels = month === null ? MONTHS : dayLabels(year, month)
  // Months to come are not 0.
  const today = todayInJakarta()
  const begun =
    today >= range.to
      ? labels.length
      : today < range.from
        ? 0
        : Number(month === null ? today.slice(5, 7) : today.slice(8, 10))
  const build = (data: typeof now.data, y: number, m: number | null, length: number) =>
    data ? (m === null ? buildSeries(data, y) : buildDailySeries(data, y, m)).slice(0, length) : []
  const earlier = build(other.data, p.year, p.month, profit ? begun : labels.length)
  const name = profit ? DELIVERED_LABEL : `${label} ${periodLabel(p.year, p.month)}`
  // An empty year draws no line.
  const comparison = earlier.some((v) => v !== 0) ? name : undefined
  return {
    labels,
    comparison,
    series: {
      [label]: build(now.data, year, month, begun),
      ...(comparison ? { [comparison]: earlier } : {}),
    } as Record<string, number[]>,
    isError: now.isError || other.isError,
  }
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
