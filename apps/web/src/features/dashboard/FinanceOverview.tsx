import { useNavigate } from "@tanstack/react-router"
import StatCard from "@/components/shared/StatCard"
import { useMe } from "@/features/auth/hooks"
import { formatNumber, formatRupiah, formatRupiahAxis, PENDING_FIGURE, toNum } from "@/lib/format"
import { canViewFinancial } from "@/lib/rbac"
import { ui } from "@/lib/ui"
import type { DashboardCashOutlook, DashboardSummary } from "@/types/api"
import { invoiceSearch } from "./cardSearch"
import FiguresHeader from "./FiguresHeader"
import FindingList from "./FindingList"
import { billFindings } from "./findings"
import {
  useDashboardBills,
  useDashboardExport,
  useDashboardFigures,
  useDashboardRange,
} from "./hooks"
import { changeText } from "./period"
import StatusBars from "./StatusBars"
import TaskList from "./TaskList"
import TopList from "./TopList"
import TrendPanel, { type ChartTab } from "./TrendPanel"
import { billRows } from "./topRows"

const TABS: ChartTab[] = [
  { label: "Pendapatan", metric: "revenue", money: true },
  { label: "Pengeluaran", metric: "expenses", money: true },
  { label: "Laba Bersih", metric: "profit", money: true },
]

const OPEN_STATUSES = ["draft", "sent", "overdue"]

// Money waiting now, then a span's result.
export default function FinanceOverview() {
  const head = canViewFinancial(useMe().data?.role)
  const { data: bills, isError } = useDashboardBills()
  const findings = billFindings(bills)
  const payables = billRows(bills?.payables ?? [], "nota")
  return (
    <div className={ui.pageContent}>
      <div className={ui.pageHeader}>
        <h1 className={ui.pageTitle}>Dashboard Keuangan</h1>
      </div>
      <TaskList area="finance" />
      <FindingList findings={findings} />
      {isError && (
        <p role="alert" className={ui.alert}>
          Gagal memuat piutang dan hutang. Muat ulang halaman untuk mencoba lagi.
        </p>
      )}
      {bills?.outlook && <CashOutlook cash={bills.outlook} />}
      {bills && (
        <div
          className={`grid grid-cols-1 gap-4 ${payables.length > 0 && bills.receivables.length > 0 ? "lg:grid-cols-2" : ""}`}
        >
          <TopList
            title="Klien dengan Piutang Terbesar"
            caption="Sisa tagihan yang belum dibayar hari ini."
            kind="client"
            rows={billRows(bills.receivables, "invoice")}
          />
          <TopList
            title="Vendor dengan Hutang Terbesar"
            caption="Sisa nota yang belum dibayar hari ini."
            kind="vendor"
            rows={payables}
          />
        </div>
      )}
      {head && <MoneyResult />}
    </div>
  )
}

// Balance, due bills, what is left.
function CashOutlook({ cash }: { cash: DashboardCashOutlook }) {
  const navigate = useNavigate()
  const left = toNum(cash.balance) + toNum(cash.receivable) - toNum(cash.payable)
  return (
    <section aria-labelledby="cash-title" className="flex flex-col gap-3">
      <h2 id="cash-title" className={ui.sectionTitle}>
        Kas 30 Hari ke Depan
      </h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Saldo Hari Ini"
          value={formatRupiah(cash.balance)}
          note="Semua rekening di Kas & Bank"
          onClick={() => void navigate({ to: "/cash-entries" })}
        />
        <StatCard
          label="Piutang Jatuh Tempo"
          value={formatRupiah(cash.receivable)}
          note="Termasuk yang terlambat"
          onClick={() => void navigate({ to: "/receivables" })}
        />
        <StatCard
          label="Hutang Jatuh Tempo"
          value={formatRupiah(cash.payable)}
          note="Termasuk yang terlambat"
          onClick={() => void navigate({ to: "/payables" })}
        />
        <StatCard
          label="Perkiraan Saldo"
          value={formatRupiah(left)}
          note="Kalau semua tagihan itu dibayar"
        />
      </div>
    </section>
  )
}

// Paid invoices of a span.
function MoneyResult() {
  const navigate = useNavigate()
  const days = useDashboardRange()
  const { period, before } = days
  const { summary, previous, isError } = useDashboardFigures(period, before)
  const { exporting, exportXlsx } = useDashboardExport()
  const openInvoices = (status?: string) =>
    void navigate({ to: "/invoices", search: invoiceSearch(period, status) })

  const unpaid = (summary?.invoiceStatuses ?? [])
    .filter((s) => OPEN_STATUSES.includes(s.status))
    .reduce((sum, s) => sum + s.count, 0)

  // Open bills would fake a drop.
  const money = (pick: (s: DashboardSummary) => string) => {
    const was = previous ? toNum(pick(previous)) : 0
    return {
      value: summary ? formatRupiah(pick(summary)) : PENDING_FIGURE,
      note:
        !summary || was === 0
          ? undefined
          : unpaid === 0
            ? changeText(toNum(pick(summary)), was, formatRupiahAxis)
            : `Sebelumnya ${formatRupiahAxis(was)}`,
      onClick: () => openInvoices("paid"),
    }
  }
  return (
    <section aria-labelledby="figures-title" className="flex flex-col gap-4">
      <FiguresHeader title="Hasil Keuangan" days={days} failed={isError}>
        <button
          type="button"
          className={ui.btnOutline}
          disabled={exporting}
          onClick={() => void exportXlsx(period)}
        >
          Ekspor Excel
        </button>
      </FiguresHeader>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Pendapatan" {...money((s) => s.totalRevenue)} />
        <StatCard label="Pengeluaran" {...money((s) => s.totalExpenses)} />
        <StatCard label="Laba Bersih" {...money((s) => s.totalProfit)} />
      </div>
      <p className="m-0 text-[13px] text-dark-600">
        Dihitung dari invoice yang sudah dibayar, sebelum PPN.
        {unpaid > 0 &&
          ` Ada ${formatNumber(unpaid)} invoice di periode ini yang belum dibayar, jadi angkanya masih bisa naik.`}
      </p>
      <TrendPanel tabs={TABS} period={period} before={before} />
      <StatusBars
        title="Status Invoice"
        items={summary?.invoiceStatuses}
        rows={5}
        onOpen={openInvoices}
      />
    </section>
  )
}
