import { useNavigate } from "@tanstack/react-router"
import StatCard from "@/components/shared/StatCard"
import { useMe } from "@/features/auth/hooks"
import {
  formatNumber,
  formatPercent,
  formatRupiah,
  formatRupiahAxis,
  PENDING_FIGURE,
  toNum,
} from "@/lib/format"
import { setsPrices } from "@/lib/rbac"
import { ui } from "@/lib/ui"
import { ACTIVE_PO, documentSearch } from "./cardSearch"
import FiguresHeader from "./FiguresHeader"
import FindingList from "./FindingList"
import { marginPct, salesFindings } from "./findings"
import {
  useDashboardFigures,
  useDashboardFindings,
  useDashboardRange,
  useDashboardRankings,
} from "./hooks"
import { approval, changeText } from "./period"
import StatusBars from "./StatusBars"
import TaskList from "./TaskList"
import TrendPanel, { type ChartTab } from "./TrendPanel"

const SALES_TAB: ChartTab = { label: "Nilai Penjualan", metric: "sales", money: true }
const QUOTATION_TAB: ChartTab = { label: "Quotation", metric: "quotation", money: false }

// Work, then sales from quotation to PO.
export default function OperationsOverview() {
  const navigate = useNavigate()
  // Input staff see no selling figure.
  const sales = setsPrices(useMe().data?.role)
  const days = useDashboardRange()
  const { period, before } = days
  const { summary, previous, isError } = useDashboardFigures(period, before)
  const followUps = useDashboardFindings(sales)
  const clients = useDashboardRankings("client", "value", period, before, sales)
  const findings = sales
    ? salesFindings({ summary, previous, clients: clients.data, followUps: followUps.data })
    : []
  const openQuotations = (status?: string) =>
    void navigate({ to: "/quotations", search: documentSearch(period, status) })
  const openPos = (status: string) =>
    void navigate({ to: "/purchase-orders", search: documentSearch(period, status) })

  const deals = approval(summary?.quotationStatuses ?? [])
  const dealsBefore = approval(previous?.quotationStatuses ?? [])
  const margin = marginPct(summary)
  const marginBefore = marginPct(previous)

  return (
    <div className={ui.pageContent}>
      <div className={ui.pageHeader}>
        <h1 className={ui.pageTitle}>Dashboard Operasional</h1>
      </div>
      <TaskList area="operations" />
      <FindingList findings={findings} />
      <section aria-labelledby="figures-title" className="flex flex-col gap-4">
        <FiguresHeader title="Kinerja Penjualan" days={days} failed={isError} />
        <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${sales ? "xl:grid-cols-4" : ""}`}>
          {sales && (
            <>
              <StatCard
                label="Nilai Penjualan"
                value={summary ? formatRupiah(summary.totalSales) : PENDING_FIGURE}
                note={
                  summary && previous
                    ? changeText(
                        toNum(summary.totalSales),
                        toNum(previous.totalSales),
                        formatRupiahAxis,
                      )
                    : undefined
                }
                onClick={() => openPos(ACTIVE_PO)}
              />
              <StatCard
                label="Margin Estimasi"
                value={margin === undefined ? PENDING_FIGURE : formatPercent(margin)}
                note={
                  marginBefore === undefined
                    ? undefined
                    : `Sebelumnya ${formatPercent(marginBefore)}`
                }
                onClick={() => void navigate({ to: "/profit-report", search: days.range })}
              />
            </>
          )}
          <StatCard
            label="Quotation Disetujui"
            value={deals.rate}
            note={
              deals.note &&
              `${deals.note}${dealsBefore.note ? `. Sebelumnya ${dealsBefore.rate}` : ""}`
            }
            onClick={() => openQuotations("accepted")}
          />
          <StatCard
            label="Purchase Order"
            value={summary ? formatNumber(summary.totalPo) : PENDING_FIGURE}
            note={
              summary && previous
                ? changeText(summary.totalPo, previous.totalPo, formatNumber)
                : undefined
            }
            onClick={() => openPos(ACTIVE_PO)}
          />
        </div>
        <TrendPanel
          tabs={sales ? [SALES_TAB, QUOTATION_TAB] : [QUOTATION_TAB]}
          period={period}
          before={before}
        />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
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
        </div>
      </section>
    </div>
  )
}
