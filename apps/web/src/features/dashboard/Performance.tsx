import { useNavigate } from "@tanstack/react-router"
import { useState } from "react"
import StatCard from "@/components/shared/StatCard"
import { addDays } from "@/lib/date-range"
import {
  formatDateShort,
  formatNumber,
  formatRupiah,
  formatRupiahAxis,
  PENDING_FIGURE,
  toNum,
} from "@/lib/format"
import { pill, ui } from "@/lib/ui"
import type { DashboardMetric, DashboardSummary } from "@/types/api"
import { ACTIVE_PO, documentSearch, invoiceSearch } from "./cardSearch"
import { useDashboardExport, useDashboardPeriod, useDashboardTrend } from "./hooks"
import PeriodSelect from "./PeriodSelect"
import { approval, changeText, periodLabel } from "./period"
import StatusBars from "./StatusBars"
import TrendChart from "./TrendChart"

type ChartTab = { label: string; metric: DashboardMetric; money: boolean }

const MONEY_TABS: ChartTab[] = [
  { label: "Pendapatan", metric: "revenue", money: true },
  { label: "Pengeluaran", metric: "expenses", money: true },
  { label: "Laba Bersih", metric: "profit", money: true },
]
const SALES_TABS: ChartTab[] = [{ label: "Quotation", metric: "quotation", money: false }]

// Rupiah axis steps at least 1 Jt.
const RP_AXIS_STEP = 1_000_000

type PerformanceProps = { financial: boolean; sales: boolean }

// Figures of a period, role gated.
export default function Performance({ financial, sales }: PerformanceProps) {
  const navigate = useNavigate()
  const tabs = [...(financial ? MONEY_TABS : []), ...(sales ? SALES_TABS : [])]
  const [metric, setMetric] = useState(tabs[0].metric)
  const tab = tabs.find((t) => t.metric === metric) ?? tabs[0]
  const {
    filters,
    setFilters,
    year,
    month,
    period,
    before,
    settled,
    summary,
    previous,
    isError: summaryFailed,
  } = useDashboardPeriod()
  const trend = useDashboardTrend(tab.metric, tab.label, year, month)
  const { exporting, exportXlsx } = useDashboardExport()
  const shown = filters ? periodLabel(year, month) : "Semua Tahun"

  const openInvoices = (status?: string) =>
    void navigate({ to: "/invoices", search: invoiceSearch(period, status) })
  const openQuotations = (status?: string) =>
    void navigate({ to: "/quotations", search: documentSearch(period, status) })
  const openPos = (status: string) =>
    void navigate({ to: "/purchase-orders", search: documentSearch(period, status) })

  // Open bills would fake a drop.
  const money = (pick: (s: DashboardSummary) => string) => ({
    value: summary ? formatRupiah(pick(summary)) : PENDING_FIGURE,
    note:
      settled && summary && previous
        ? changeText(toNum(pick(summary)), toNum(pick(previous)), formatRupiahAxis)
        : undefined,
    onClick: () => openInvoices("paid"),
  })
  const count = (pick: (s: DashboardSummary) => number) => ({
    value: summary ? formatNumber(pick(summary)) : PENDING_FIGURE,
    note: summary && previous ? changeText(pick(summary), pick(previous), formatNumber) : undefined,
  })
  const deals = approval(summary?.quotationStatuses ?? [])

  return (
    <section aria-labelledby="figures-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="figures-title" className={ui.sectionTitle}>
          Kinerja {shown}
        </h2>
        <div className={ui.pageActionsTight}>
          <PeriodSelect value={filters} onChange={setFilters} />
          {financial && (
            <button
              type="button"
              className={ui.btnOutline}
              disabled={exporting}
              onClick={() => void exportXlsx(year)}
            >
              Ekspor Excel
            </button>
          )}
        </div>
      </div>

      {(summaryFailed || trend.isError) && (
        <p role="alert" className={ui.alert}>
          Gagal memuat angka dashboard. Muat ulang halaman untuk mencoba lagi.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {financial && (
          <>
            <StatCard label="Pendapatan" {...money((s) => s.totalRevenue)} />
            <StatCard label="Pengeluaran" {...money((s) => s.totalExpenses)} />
            <StatCard label="Laba Bersih" {...money((s) => s.totalProfit)} />
          </>
        )}
        {sales && (
          <>
            <StatCard
              label="Quotation Dibuat"
              {...count((s) => s.totalQuotations)}
              onClick={() => openQuotations()}
            />
            <StatCard
              label="Quotation Disetujui"
              value={deals.rate}
              note={deals.note}
              onClick={() => openQuotations("accepted")}
            />
            <StatCard
              label="Purchase Order"
              {...count((s) => s.totalPo)}
              onClick={() => openPos(ACTIVE_PO)}
            />
          </>
        )}
      </div>
      <p className="m-0 text-[13px] text-dark-600">
        {financial &&
          "Pendapatan (DPP), pengeluaran dan laba bersih dihitung dari invoice yang sudah dibayar. "}
        {before &&
          `Pembanding adalah ${formatDateShort(before.from)} sampai ${formatDateShort(addDays(before.to, -1))}. `}
        {financial &&
          before &&
          !settled &&
          "Angka keuangan baru dibandingkan setelah periodenya selesai, karena masih ada invoice yang belum dibayar."}
      </p>

      <div className={ui.panel}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="m-0 text-sm font-semibold text-dark-900">
            {tab.label} per {month === null ? "Bulan" : "Hari"} {periodLabel(year, month)}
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
            {tab.label} {periodLabel(year, month)}
          </li>
          {trend.comparison && (
            <li className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="inline-block w-6 border-t-2 border-dashed border-dark-500"
              />
              {trend.comparison}
            </li>
          )}
        </ul>
      </div>

      <div
        className={`grid grid-cols-1 gap-4 ${
          financial && sales ? "lg:grid-cols-3" : sales ? "lg:grid-cols-2" : ""
        }`}
      >
        {sales && (
          <>
            <StatusBars
              title="Status Quotation"
              items={summary?.quotationStatuses}
              rows={6}
              onOpen={openQuotations}
            />
            <StatusBars
              title="Status Purchase Order"
              items={summary?.poStatuses}
              rows={5}
              onOpen={openPos}
            />
          </>
        )}
        {financial && (
          <StatusBars
            title="Status Invoice"
            items={summary?.invoiceStatuses}
            rows={5}
            onOpen={openInvoices}
          />
        )}
      </div>
    </section>
  )
}
