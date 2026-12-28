import { Link } from "@tanstack/react-router"
import { todayInJakarta } from "@/lib/date-range"
import { formatNumber, PENDING_FIGURE } from "@/lib/format"
import { ui } from "@/lib/ui"
import { dueSoonSearch, statusCount } from "./helpers"
import { useDashboardSummary } from "./hooks"

// Work waiting now, whatever the period.
export default function InvoiceAlerts() {
  const { data: summary } = useDashboardSummary()
  // Tile count, one Terlambat source
  const overdue = statusCount(summary?.invoiceStatuses, "overdue") ?? summary?.invoicesOverdue ?? 0
  const fig = (n: number | undefined) => (summary ? formatNumber(n ?? 0) : PENDING_FIGURE)
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div className="flex items-center justify-between gap-4 rounded-xl border border-warning/30 bg-warning/10 px-6 py-6">
        <div>
          <h2 className="text-xl font-bold text-accent-900">
            {fig(summary?.invoicesDueSoon)} Invoice
          </h2>
          <p className="mt-1 text-overline font-semibold uppercase tracking-[0.05em] text-accent-800/70">
            Invoice segera jatuh tempo
          </p>
        </div>
        <Link
          to="/invoices"
          search={dueSoonSearch(todayInJakarta())}
          aria-label="Tinjau invoice segera jatuh tempo"
          className={`${ui.btnPrimary} no-underline`}
        >
          Tinjau
        </Link>
      </div>
      <div className="flex items-center justify-between gap-4 rounded-xl border border-error/30 bg-error/10 px-6 py-6">
        <div>
          <h2 className="text-xl font-bold text-red-800">{fig(overdue)} Invoice</h2>
          <p className="mt-1 text-overline font-semibold uppercase tracking-[0.05em] text-red-700/70">
            Invoice terlambat
          </p>
        </div>
        <Link
          to="/invoices"
          search={{ status: "overdue" }}
          aria-label="Tinjau invoice terlambat"
          className={`${ui.btnPrimary} no-underline`}
        >
          Tinjau
        </Link>
      </div>
    </div>
  )
}
