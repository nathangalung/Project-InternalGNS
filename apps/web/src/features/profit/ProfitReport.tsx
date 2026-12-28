import { useMemo, useState } from "react"
import ActiveFilters from "@/components/shared/ActiveFilters"
import EntityLink from "@/components/shared/EntityLink"
import FilterButton from "@/components/shared/FilterButton"
import Pagination from "@/components/shared/Pagination"
import SortHeader from "@/components/shared/SortHeader"
import StatCard from "@/components/shared/StatCard"
import StatusBadge from "@/components/shared/StatusBadge"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { useClient } from "@/features/clients/hooks"
import { filterChips } from "@/lib/filter-chips"
import { formatDate, formatRupiah, PENDING_FIGURE } from "@/lib/format"
import { emptyListText } from "@/lib/list-empty"
import { INLINE_LOOKUP } from "@/lib/query-client"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import * as profitApi from "./api"
import { marginText, profitBadge, profitLabel, profitParams } from "./helpers"
import { useProfitReport, useProfitSummary } from "./hooks"
import { PROFIT_FILTERS, profitListSchema } from "./list-search"
import ProfitFilter from "./ProfitFilter"

// Laporan Laba, rows per PO.
export default function ProfitReport() {
  const [showFilter, setShowFilter] = useState(false)
  const [exporting, setExporting] = useState(false)
  const list = useListScreen(profitListSchema, "/profit-report")
  const { filters, sort, itemsPerPage, currentPage, startIndex } = list
  const filterParams = useMemo(() => profitParams(filters, sort), [filters, sort])
  const pageParams = useMemo(
    () => profitParams(filters, sort, { limit: itemsPerPage, offset: startIndex }),
    [filters, sort, itemsPerPage, startIndex],
  )
  const { data, isLoading, isError } = useProfitReport(pageParams)
  const { data: summary } = useProfitSummary(filterParams)
  const { data: client } = useClient(filters.clientId ?? undefined, INLINE_LOOKUP)
  const rows = data?.rows ?? []
  const totalItems = data?.total ?? 0
  usePageWithin(list, data?.total)

  const chips = filterChips(
    { term: "", clear: list.clearSearch },
    filters,
    PROFIT_FILTERS,
    {
      dateFrom: (v) => `Dari: ${formatDate(v)}`,
      dateTo: (v) => `Sampai: ${formatDate(v)}`,
      clientId: () => `Klien: ${client?.name ?? "..."}`,
      label: (v) => `Status Laba: ${v === "all" ? "Semua" : profitLabel(v === "actual")}`,
    },
    list.patchFilters,
  )

  const sorting = {
    sort: sort ?? { key: "date" as const, dir: "desc" as const },
    onSort: list.setSort,
    first: "desc" as const,
    tight: true,
  }

  async function exportXlsx() {
    setExporting(true)
    try {
      await profitApi.exportXlsx(filterParams)
    } catch {
      toast.error("Gagal mengekspor Laporan Laba.")
    } finally {
      setExporting(false)
    }
  }

  const fig = (text: string) => (summary ? text : PENDING_FIGURE)
  const poCount = (summary?.actualCount ?? 0) + (summary?.estimateCount ?? 0)

  return (
    <>
      <div className={ui.pageContent}>
        <div className={ui.pageHeader}>
          <div>
            <h1 className={ui.pageTitle}>Laporan Laba</h1>
            <p className="m-0 mt-1 text-sm text-dark-500">
              Nilai penjualan PO setelah diskon dan sebelum PPN, dikurangi biaya pembelian dan stok.
            </p>
          </div>
          <div className={ui.pageActions}>
            <button
              type="button"
              className={`${ui.btnOutline} min-w-[160px] whitespace-nowrap`}
              disabled={exporting}
              onClick={() => void exportXlsx()}
            >
              Ekspor Excel
            </button>
            <FilterButton onClick={() => setShowFilter(true)} />
          </div>
        </div>

        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-4">
          <StatCard label="Total Penjualan" value={fig(formatRupiah(summary?.salesValue))} />
          <StatCard label="Total Laba" value={fig(formatRupiah(summary?.profit))} tone="green" />
          <StatCard label="Margin" value={fig(marginText(summary?.marginPct))} tone="violet" />
          <StatCard
            label="PO Aktual"
            value={fig(`${summary?.actualCount ?? 0} dari ${poCount}`)}
            tone="blue"
          />
        </div>

        <ActiveFilters chips={chips} onClearAll={() => list.applyFilters(PROFIT_FILTERS)} />

        <div className={ui.tableWrap}>
          <table className="w-full min-w-[1060px] border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <th className={`${ui.thTight} w-[150px]`}>No. PO</th>
                <SortHeader label="Tanggal PO" sortKey="date" className="w-[120px]" {...sorting} />
                <th className={`${ui.thTight} w-[180px]`}>Klien</th>
                <th className={ui.thTight}>Nilai Penjualan</th>
                <th className={ui.thTight}>Biaya Estimasi</th>
                <th className={ui.thTight}>Biaya Terkini</th>
                <th className={ui.thTight}>Laba Estimasi</th>
                <SortHeader label="Laba Terkini" sortKey="profit" {...sorting} />
                <SortHeader label="Margin" sortKey="margin" className="w-[100px]" {...sorting} />
                <th className={`${ui.thTight} w-[120px]`}>Status Laba</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <TableLoadingRow colSpan={10} />}
              {isError && <TableEmptyRow colSpan={10}>Gagal memuat Laporan Laba.</TableEmptyRow>}
              {!isLoading && !isError && rows.length === 0 && (
                <TableEmptyRow colSpan={10}>
                  {emptyListText(list, "Belum ada PO untuk dilaporkan.")}
                </TableEmptyRow>
              )}
              {rows.map((r) => (
                <tr key={r.poId} className={ui.tr}>
                  <td
                    className={`${ui.tdTightCenter} font-bold text-primary-700 [overflow-wrap:anywhere]`}
                  >
                    <EntityLink kind="purchaseOrder" quotationId={r.quotationId}>
                      {r.poNumber ?? "Belum ada No. PO"}
                    </EntityLink>
                  </td>
                  <td className={ui.tdTightCenter}>{formatDate(r.poDate)}</td>
                  <td className={ui.tdTightCenter}>
                    <EntityLink kind="client" id={r.clientId} tone="name">
                      {r.clientName}
                    </EntityLink>
                  </td>
                  <td className={ui.tdTightCenter}>{formatRupiah(r.salesValue)}</td>
                  <td className={ui.tdTightCenter}>{formatRupiah(r.estimatedCost)}</td>
                  <td className={ui.tdTightCenter}>{formatRupiah(r.cost)}</td>
                  <td className={ui.tdTightCenter}>{formatRupiah(r.estimatedProfit)}</td>
                  <td className={`${ui.tdTightCenter} font-bold text-[#191C1E]`}>
                    {formatRupiah(r.profit)}
                  </td>
                  <td className={ui.tdTightCenter}>{marginText(r.marginPct)}</td>
                  <td className={ui.tdTightCenter}>
                    <StatusBadge {...profitBadge(r.isActual)}>
                      {profitLabel(r.isActual)}
                    </StatusBadge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination
            totalItems={totalItems}
            startIndex={startIndex}
            itemsPerPage={itemsPerPage}
            currentPage={currentPage}
            totalPages={list.totalPagesOf(totalItems)}
            resourceLabel="PO"
            onItemsPerPage={list.setItemsPerPage}
            onPage={list.setCurrentPage}
          />
        </div>
      </div>

      {showFilter && (
        <ProfitFilter
          initialValues={filters}
          clientName={client?.name}
          onApply={list.applyFilters}
          onClose={() => setShowFilter(false)}
        />
      )}
    </>
  )
}
