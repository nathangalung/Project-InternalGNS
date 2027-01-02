import { useQuery } from "@tanstack/react-query"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { useState } from "react"
import * as dashboardApi from "@/features/dashboard/api"
import { todayInJakarta } from "@/lib/date-range"
import { queryKeys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import type { DashboardMetric, DashboardRankingSubject } from "@/types/api"
import {
  bucketLabel,
  bucketSeries,
  buckets,
  chartUnit,
  type DayRange,
  type Period,
  previousSpan,
  readRange,
  toPeriod,
  writeRange,
} from "./period"

export function useDashboardTasks() {
  return useQuery({
    queryKey: queryKeys.dashboard.tasks,
    queryFn: dashboardApi.tasks,
    throwOnError: false,
  })
}

// The URL keeps it for Back.
export function useDashboardRange() {
  const today = todayInJakarta()
  const navigate = useNavigate()
  const raw = useSearch({ strict: false }) as Record<string, unknown>
  const range = readRange(raw, today)
  const setRange = (next: DayRange) =>
    void navigate({
      to: ".",
      search: (old: object) => ({
        ...old,
        from: undefined,
        to: undefined,
        ...writeRange(next, today),
      }),
      replace: true,
      resetScroll: false,
    })
  const period = toPeriod(range, today)
  return { range, setRange, period, before: previousSpan(period), today }
}

// A span's figures beside the span before.
export function useDashboardFigures(period: Period, before: Period) {
  const now = useDashboardSummary(period)
  const { data: previous } = useDashboardSummary(before)
  return { summary: now.data, previous, isError: now.isError }
}

// Errors stay off the route boundary.
export function useDashboardSummary(period: Period) {
  return useQuery({
    queryKey: queryKeys.dashboard.summary(period.from, period.to),
    queryFn: () => dashboardApi.summary(period),
    throwOnError: false,
  })
}

export function useDashboardFindings(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.dashboard.findings,
    queryFn: dashboardApi.findings,
    enabled,
    throwOnError: false,
  })
}

export function useDashboardBills() {
  return useQuery({
    queryKey: queryKeys.dashboard.bills,
    queryFn: dashboardApi.bills,
    throwOnError: false,
  })
}

export function useDashboardRankings(
  subject: DashboardRankingSubject,
  sort: string,
  period: Period,
  before: Period,
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.dashboard.rankings(subject, sort, period.from, period.to),
    queryFn: () => dashboardApi.rankings(subject, sort, period, before),
    enabled,
    throwOnError: false,
  })
}

function useDashboardTimeseries(
  metric: DashboardMetric,
  period: Period,
  interval: "month" | "day",
) {
  return useQuery({
    queryKey: queryKeys.dashboard.timeseries(metric, period.from, period.to, interval),
    queryFn: () => dashboardApi.timeseries(metric, period, interval),
    throwOnError: false,
  })
}

// Paid and delivered profit, dashed.
const DELIVERED_LABEL = "Laba Bersih + PO Dikirim"

// A metric beside its comparison line.
export function useDashboardTrend(
  metric: DashboardMetric,
  label: string,
  period: Period,
  before: Period,
) {
  const unit = chartUnit(period)
  const interval = unit === "Bulan" ? "month" : "day"
  const profit = metric === "profit"
  const other = profit ? period : before
  const now = useDashboardTimeseries(metric, period, interval)
  const compared = useDashboardTimeseries(profit ? "profit_delivered" : metric, other, interval)
  const starts = buckets(period, unit)
  const earlier = compared.data ? bucketSeries(compared.data, buckets(other, unit)) : []
  // An empty span draws no line.
  const comparison = earlier.some((v) => v !== 0)
    ? profit
      ? DELIVERED_LABEL
      : "Periode Sebelumnya"
    : undefined
  return {
    unit,
    labels: starts.map((s) => bucketLabel(s, unit)),
    comparison,
    series: {
      [label]: now.data ? bucketSeries(now.data, starts) : [],
      ...(comparison ? { [comparison]: earlier } : {}),
    } as Record<string, number[]>,
    isError: now.isError || compared.isError,
  }
}

// Fixed Indonesian error toast, cancel stays quiet.
export function useDashboardExport() {
  const [exporting, setExporting] = useState(false)
  const exportXlsx = async (period: Period) => {
    setExporting(true)
    try {
      await dashboardApi.exportXlsx(period)
    } catch {
      toast.error("Gagal mengunduh Excel dashboard. Coba lagi.")
    } finally {
      setExporting(false)
    }
  }
  return { exporting, exportXlsx }
}
