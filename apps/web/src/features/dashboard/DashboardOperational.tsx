import { Link, useNavigate } from "@tanstack/react-router"
import { useMemo, useState } from "react"
import ActiveFilters from "@/components/shared/ActiveFilters"
import EntityLink from "@/components/shared/EntityLink"
import FilterButton from "@/components/shared/FilterButton"
import { DashboardTabs } from "@/components/shared/PageTabs"
import StatCard from "@/components/shared/StatCard"
import StatusBadge from "@/components/shared/StatusBadge"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { useDashboardPeriod, useDashboardTimeseries } from "@/features/dashboard/hooks"
import { useQuotations } from "@/features/quotations/hooks"
import { buildDailySeries, buildSeries, dayLabels } from "@/lib/chart"
import { formatNumber as formatId, PENDING_FIGURE } from "@/lib/format"
import { pill, ui } from "@/lib/ui"
import type { DashboardSummary } from "@/types/api"
import ComparedWith from "./ComparedWith"
import DashboardFinancialFilter, { MONTH_LABELS, periodLabel } from "./DashboardFinancialFilter"
import { ACTIVE_PO, changeText, documentSearch, toRecentQuotation } from "./helpers"
import StatusTiles from "./StatusTiles"
import SummaryError from "./SummaryError"
import TrendChart, { CHART_MONTHS } from "./TrendChart"

const chartTabs = [{ label: "Quotation", metric: "quotation" as const }]

export default function DashboardOperational() {
  const navigate = useNavigate()
  const [activeTab, setActiveTab] = useState("Quotation")
  const [showFilter, setShowFilter] = useState(false)
  const {
    filters,
    setFilters,
    year: baseYear,
    month: selectedMonth,
    range: { from, to },
    period,
    before,
    summary,
    previous,
    isError: summaryError,
  } = useDashboardPeriod()

  const {
    data: rawQuotations,
    isPending: quotationsPending,
    isError: quotationsError,
  } = useQuotations({ limit: 5 })

  const interval: "month" | "day" = selectedMonth === null ? "month" : "day"
  const chartLabels = selectedMonth === null ? CHART_MONTHS : dayLabels(baseYear, selectedMonth)

  const tsQuotation = useDashboardTimeseries("quotation", from, to, interval)

  const series = useMemo<Record<string, number[]>>(() => {
    const quotation =
      selectedMonth === null
        ? buildSeries(tsQuotation.data, baseYear)
        : buildDailySeries(tsQuotation.data, baseYear, selectedMonth)
    return {
      Quotation: quotation,
    }
  }, [tsQuotation.data, baseYear, selectedMonth])

  // Figure and its change, dash while loading.
  const card = (pick: (s: DashboardSummary) => number) => ({
    value: summary ? formatId(pick(summary)) : PENDING_FIGURE,
    note: summary && previous ? changeText(pick(summary), pick(previous)) : undefined,
  })
  const openQuotations = (status?: string) =>
    void navigate({ to: "/quotations", search: documentSearch(period, status) })
  const openPos = (status: string) =>
    void navigate({ to: "/purchase-orders", search: documentSearch(period, status) })

  const statusLabels = summary?.quotationStatuses
  const recentQuotations = useMemo(
    () => (rawQuotations?.rows ?? []).slice(0, 5).map((q) => toRecentQuotation(q, statusLabels)),
    [rawQuotations, statusLabels],
  )

  return (
    <>
      <div className={ui.pageContent}>
        <div className={ui.pageHeader}>
          <h1 className={ui.pageTitle}>Dashboard Operasional</h1>
          <div className={ui.pageActionsTight}>
            <FilterButton onClick={() => setShowFilter(true)} />
          </div>
        </div>
        <DashboardTabs active="dashboard-operational" />

        <SummaryError show={summaryError} />

        {filters && (
          <ActiveFilters
            chips={[
              { key: "year", label: `Tahun ${filters.year}` },
              ...(selectedMonth !== null
                ? [{ key: "month", label: MONTH_LABELS[selectedMonth] }]
                : []),
            ]}
            onClearAll={() => setFilters(null)}
          />
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard
            label="Total Quotation"
            {...card((s) => s.totalQuotations)}
            onClick={() => openQuotations()}
          />
          <StatCard
            label="Total Quotation Ditolak"
            {...card((s) => s.totalQuotationsRejected)}
            onClick={() => openQuotations("rejected")}
          />
          <StatCard
            label="Total Purchase Order Aktif"
            {...card((s) => s.totalPo)}
            onClick={() => openPos(ACTIVE_PO)}
          />
        </div>
        <ComparedWith span={before} />

        <StatusTiles
          title="Status Quotation"
          items={summary?.quotationStatuses}
          slots={6}
          onOpen={openQuotations}
        />
        <StatusTiles
          title="Status Purchase Order"
          items={summary?.poStatuses}
          slots={5}
          onOpen={openPos}
        />

        <div className={ui.panel}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className={ui.sectionTitle}>
              Tren Performa Operasional {periodLabel(baseYear, selectedMonth)}
            </h2>
            <div className="flex flex-wrap gap-2">
              {chartTabs.map((tab) => (
                <button
                  key={tab.label}
                  type="button"
                  aria-pressed={activeTab === tab.label}
                  className={pill(activeTab === tab.label)}
                  onClick={() => setActiveTab(tab.label)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
          <TrendChart series={series} activeKey={activeTab} monthLabels={chartLabels} />
        </div>

        <div className={ui.tableWrap}>
          <div className="flex items-center justify-between border-b border-[#F1F5F9] bg-[rgba(242,244,246,0.3)] px-8 py-5">
            <h2 className="text-lg font-bold leading-7 tracking-[-0.45px] text-[#191C1E]">
              Quotation Terkini
            </h2>
            <Link to="/quotations" className={`${ui.btnPrimary} no-underline`}>
              Lihat Semua
            </Link>
          </div>

          <table className="w-full border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <th className={`${ui.thCenter} w-[150px]`}>Nomor Quotation</th>
                <th className={`${ui.thCenter} w-[80px]`}>Versi</th>
                <th className={`${ui.thCenter} w-[200px]`}>Nama Klien</th>
                <th className={`${ui.thCenter} w-[140px]`}>Tanggal</th>
                <th className={`${ui.thCenter} w-[130px]`}>Jumlah Produk</th>
                <th className={`${ui.thCenter} w-[160px]`}>Total Penawaran</th>
                <th className={`${ui.thCenter} w-[130px]`}>Status</th>
              </tr>
            </thead>
            <tbody>
              {quotationsPending && <TableLoadingRow colSpan={7} />}
              {quotationsError && (
                <TableEmptyRow colSpan={7}>Gagal memuat Quotation terkini.</TableEmptyRow>
              )}
              {!quotationsPending && !quotationsError && recentQuotations.length === 0 && (
                <TableEmptyRow colSpan={7}>Belum ada Quotation.</TableEmptyRow>
              )}
              {recentQuotations.map((row) => (
                <tr key={row.id} className={ui.tr}>
                  <td className={`${ui.tdCenter} whitespace-nowrap font-bold text-primary-700`}>
                    <EntityLink kind="quotation" id={row.id}>
                      {row.quotationNo}
                    </EntityLink>
                  </td>
                  <td className={ui.tdCenter}>{row.version}</td>
                  <td className={`${ui.tdCenter} font-medium text-[#191C1E]`}>
                    <EntityLink kind="client" id={row.clientId} tone="name">
                      {row.client}
                    </EntityLink>
                  </td>
                  <td className={ui.tdCenter}>{row.date}</td>
                  <td className={ui.tdCenter}>{row.productCount}</td>
                  <td className={`${ui.tdCenter} font-bold text-[#191C1E]`}>{row.total}</td>
                  <td className={ui.tdCenter}>
                    <StatusBadge bg={row.badge.bg} color={row.badge.color}>
                      {row.label}
                    </StatusBadge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {showFilter && (
        <DashboardFinancialFilter
          title="Filter Dashboard Operasional"
          onClose={() => setShowFilter(false)}
          initialValues={filters ?? undefined}
          onApply={(f) => setFilters(f)}
        />
      )}
    </>
  )
}
