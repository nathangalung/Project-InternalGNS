import { useState } from "react"
import { formatNumber, formatRupiah, formatRupiahAxis } from "@/lib/format"
import { pill, ui } from "@/lib/ui"
import type { DashboardMetric } from "@/types/api"
import { useDashboardTrend } from "./hooks"
import { type Period, periodText } from "./period"
import TrendChart from "./TrendChart"

export type ChartTab = { label: string; metric: DashboardMetric; money: boolean }

// Rupiah axis steps at least 1 Jt.
const RP_AXIS_STEP = 1_000_000

// A single chart, its metric picked.
export default function TrendPanel({
  tabs,
  period,
  before,
}: {
  tabs: ChartTab[]
  period: Period
  before: Period
}) {
  const [metric, setMetric] = useState(tabs[0].metric)
  const tab = tabs.find((t) => t.metric === metric) ?? tabs[0]
  const trend = useDashboardTrend(tab.metric, tab.label, period, before)
  // A single day draws no line.
  if (trend.labels.length < 2) return null
  return (
    <div className={ui.panel}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="m-0 text-sm font-semibold text-dark-900">
          {tab.label} per {trend.unit}
        </h3>
        {tabs.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {tabs.map((t) => (
              <button
                key={t.metric}
                type="button"
                aria-pressed={t === tab}
                className={pill(t === tab)}
                onClick={() => setMetric(t.metric)}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {trend.isError && (
        <p role="alert" className={`mb-4 ${ui.alert}`}>
          Gagal memuat grafik. Muat ulang halaman untuk mencoba lagi.
        </p>
      )}
      <TrendChart
        series={trend.series}
        activeKey={tab.label}
        comparisonKey={trend.comparison}
        labels={trend.labels}
        formatValue={tab.money ? formatRupiah : formatNumber}
        formatAxisTick={tab.money ? formatRupiahAxis : formatNumber}
        minStep={tab.money ? RP_AXIS_STEP : 1}
      />
      <ul
        aria-label="Keterangan grafik"
        className="m-0 mt-3 flex list-none flex-wrap gap-x-6 gap-y-2 p-0 text-[13px] text-dark-600"
      >
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className="inline-block h-0.5 w-6 bg-primary-700" />
          {tab.label} {periodText(period)}
        </li>
        {trend.comparison && (
          <li className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-block w-6 border-t-2 border-dashed border-dark-500"
            />
            {trend.comparison}
            {tab.metric !== "profit" && ` (${periodText(before)})`}
          </li>
        )}
      </ul>
    </div>
  )
}
