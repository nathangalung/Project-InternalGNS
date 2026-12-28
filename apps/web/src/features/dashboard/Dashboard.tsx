import { Link, useNavigate } from "@tanstack/react-router"
import { useMemo, useState } from "react"
import ActiveFilters from "@/components/shared/ActiveFilters"
import StatCard from "@/components/shared/StatCard"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useMe } from "@/features/auth/hooks"
import {
  useDashboardExport,
  useDashboardSummary,
  useDashboardTimeseries,
} from "@/features/dashboard/hooks"
import { buildSeries, yearRange } from "@/lib/chart"
import { yearInJakarta } from "@/lib/date-range"
import {
  formatNumber as formatId,
  formatRupiah as formatRp,
  formatRupiahAxis as formatRpAxis,
  PENDING_FIGURE,
  toNum,
} from "@/lib/format"
import { canViewFinancial } from "@/lib/rbac"
import { pill, ui } from "@/lib/ui"
import type { DashboardMetric } from "@/types/api"
import { YEAR_OPTIONS } from "./DashboardFinancialFilter"
import { type CardKey, cardRoute, REVENUE_LABEL, RP_AXIS_STEP, statusCount } from "./helpers"
import SummaryError from "./SummaryError"
import TrendChart from "./TrendChart"

const chartTabs: { label: string; metric: DashboardMetric }[] = [
  { label: "Quotation", metric: "quotation" },
  { label: "Invoice", metric: "invoice" },
  { label: REVENUE_LABEL, metric: "revenue" },
  { label: "Laba Bersih", metric: "profit" },
  { label: "PPN", metric: "ppn" },
]

// Year menu card look.
const yearPanel = "w-auto min-w-[130px] overflow-hidden rounded-lg border-dark-200 py-0 shadow-lg"

function yearRow(active: boolean): string {
  return `block h-auto px-3.5 py-2 text-[13px] transition-colors ${
    active ? "bg-primary-50 font-semibold text-primary-700" : "font-medium text-dark-600"
  }`
}

const RP_METRICS: ReadonlyArray<string> = [REVENUE_LABEL, "Laba Bersih", "PPN"]

export default function Dashboard() {
  const navigate = useNavigate()
  const [activeTab, setActiveTab] = useState("Quotation")
  const { data: me } = useMe()
  // Financial figures for superadmin and finance head
  const canFinance = canViewFinancial(me?.role)
  const visibleTabs = canFinance ? chartTabs : chartTabs.filter((tab) => tab.metric === "quotation")
  const { data: summary, isError: summaryError } = useDashboardSummary()
  const { exporting, exportXlsx } = useDashboardExport()

  // Click handler only when reachable
  const cardLink = (key: CardKey) => {
    const to = cardRoute(key, me?.role)
    return to ? () => void navigate({ to }) : undefined
  }

  const thisYear = yearInJakarta()
  const [baseYear, setBaseYear] = useState(thisYear)
  const yearOptions = YEAR_OPTIONS
  const { from, to } = yearRange(baseYear)

  const tsQuotation = useDashboardTimeseries("quotation", from, to)
  const tsInvoice = useDashboardTimeseries("invoice", from, to, "month", canFinance)
  const tsRevenue = useDashboardTimeseries("revenue", from, to, "month", canFinance)
  const tsProfit = useDashboardTimeseries("profit", from, to, "month", canFinance)
  const tsPpn = useDashboardTimeseries("ppn", from, to, "month", canFinance)

  const series = useMemo<Record<string, number[]>>(
    () => ({
      Quotation: buildSeries(tsQuotation.data, baseYear),
      Invoice: buildSeries(tsInvoice.data, baseYear),
      [REVENUE_LABEL]: buildSeries(tsRevenue.data, baseYear),
      "Laba Bersih": buildSeries(tsProfit.data, baseYear),
      PPN: buildSeries(tsPpn.data, baseYear),
    }),
    [tsQuotation.data, tsInvoice.data, tsRevenue.data, tsProfit.data, tsPpn.data, baseYear],
  )

  const totalRevenue = toNum(summary?.totalRevenue)
  const totalExpenses = toNum(summary?.totalExpenses)
  const totalProfit = toNum(summary?.totalProfit)
  const totalPpn = toNum(summary?.totalPpn)
  const totalQuotation = summary?.totalQuotations ?? 0
  const totalRejected = summary?.totalQuotationsRejected ?? 0
  const totalPo = summary?.totalPo ?? 0
  const totalInvoice = summary?.totalInvoices ?? 0
  const totalPaid = summary?.totalInvoicesPaid ?? 0
  const dueSoon = summary?.invoicesDueSoon ?? 0
  // Tile count, one Terlambat source
  const overdue = statusCount(summary?.invoiceStatuses, "overdue") ?? summary?.invoicesOverdue ?? 0
  // Dash until the summary arrives
  const fig = (text: string) => (summary ? text : PENDING_FIGURE)

  return (
    <div className={ui.pageContent}>
      <div className={ui.pageHeader}>
        <h1 className={ui.pageTitle}>Dashboard Utama</h1>
        <div className="flex flex-wrap items-center gap-2.5">
          {canFinance && (
            <button
              type="button"
              className={ui.btnOutline}
              disabled={exporting}
              onClick={() => void exportXlsx(baseYear)}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              Ekspor Excel
            </button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger className={ui.btnPrimary}>
              <svg
                viewBox="0 0 24 24"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <line x1="4" y1="6" x2="20" y2="6" />
                <line x1="7" y1="12" x2="17" y2="12" />
                <line x1="10" y1="18" x2="14" y2="18" />
              </svg>
              Grafik: {baseYear}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={4} className={yearPanel}>
              <DropdownMenuRadioGroup value={baseYear}>
                {yearOptions.map((y) => (
                  <DropdownMenuRadioItem
                    key={y}
                    value={y}
                    indicator={false}
                    onClick={() => setBaseYear(y)}
                    className={yearRow(y === baseYear)}
                  >
                    Tahun {y}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <SummaryError show={summaryError} />

      {canFinance && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <StatCard
            label={`Total ${REVENUE_LABEL}`}
            value={fig(formatRp(totalRevenue))}
            onClick={cardLink("invoices")}
          />
          <StatCard
            label="Total Pengeluaran"
            value={fig(formatRp(totalExpenses))}
            onClick={cardLink("purchaseOrders")}
          />
        </div>
      )}

      {canFinance && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-4">
          <StatCard
            label="Total Laba Bersih"
            value={fig(formatRp(totalProfit))}
            onClick={cardLink("invoices")}
          />
          <StatCard
            label="Total PPN"
            value={fig(formatRp(totalPpn))}
            onClick={cardLink("invoices")}
          />
          <StatCard
            label="Total Invoice"
            value={fig(formatId(totalInvoice))}
            onClick={cardLink("invoices")}
          />
        </div>
      )}

      <div
        className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${canFinance ? "min-[1400px]:grid-cols-4" : "lg:grid-cols-3"}`}
      >
        <StatCard
          label="Total Quotation"
          value={fig(formatId(totalQuotation))}
          onClick={cardLink("quotations")}
        />
        <StatCard
          label="Total Quotation Ditolak"
          value={fig(formatId(totalRejected))}
          onClick={cardLink("quotations")}
        />
        <StatCard
          label="Total Purchase Order Aktif"
          value={fig(formatId(totalPo))}
          onClick={cardLink("purchaseOrders")}
        />
        {canFinance && (
          <StatCard
            label="Total Invoice Dibayar"
            value={fig(formatId(totalPaid))}
            onClick={cardLink("invoices")}
          />
        )}
      </div>

      {/* Chart */}
      <ActiveFilters
        chips={[
          {
            key: "year",
            label: `Grafik: Tahun ${baseYear}`,
            onRemove: baseYear !== thisYear ? () => setBaseYear(thisYear) : undefined,
          },
        ]}
      />
      <div className={ui.panel}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className={ui.sectionTitle}>Tren Performa</h2>
          <div className="flex flex-wrap gap-2">
            {visibleTabs.map((tab) => (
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
        <TrendChart
          series={series}
          activeKey={activeTab}
          formatValue={(v) =>
            RP_METRICS.includes(activeTab)
              ? `Rp${v.toLocaleString("id-ID")}`
              : v.toLocaleString("id-ID")
          }
          formatAxisTick={(v) =>
            RP_METRICS.includes(activeTab) ? formatRpAxis(v) : v.toLocaleString("id-ID")
          }
          minStep={RP_METRICS.includes(activeTab) ? RP_AXIS_STEP : 1}
        />
      </div>

      {canFinance && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-4 rounded-xl border border-warning/30 bg-warning/10 px-6 py-6">
            <div>
              <h2 className="text-xl font-bold text-accent-900">
                {fig(formatId(dueSoon))} Invoice
              </h2>
              <p className="mt-1 text-overline font-semibold uppercase tracking-[0.05em] text-accent-800/70">
                Invoice segera jatuh tempo
              </p>
            </div>
            <Link to="/invoices" className={`${ui.btnPrimary} no-underline`}>
              Tinjau
            </Link>
          </div>
          <div className="flex items-center justify-between gap-4 rounded-xl border border-error/30 bg-error/10 px-6 py-6">
            <div>
              <h2 className="text-xl font-bold text-red-800">{fig(formatId(overdue))} Invoice</h2>
              <p className="mt-1 text-overline font-semibold uppercase tracking-[0.05em] text-red-700/70">
                Invoice terlambat
              </p>
            </div>
            <Link to="/invoices" className={`${ui.btnPrimary} no-underline`}>
              Tinjau
            </Link>
          </div>
        </div>
      )}
    </div>
  )
}
