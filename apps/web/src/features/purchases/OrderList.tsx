import { useMemo } from "react"
import ActiveFilters from "@/components/shared/ActiveFilters"
import EntityLink from "@/components/shared/EntityLink"
import LoadError from "@/components/shared/LoadError"
import Pagination from "@/components/shared/Pagination"
import SearchInput from "@/components/shared/SearchInput"
import StatusBadge from "@/components/shared/StatusBadge"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { filterChips } from "@/lib/filter-chips"
import { formatDate } from "@/lib/format"
import { emptyListText } from "@/lib/list-empty"
import { lookupFailure } from "@/lib/lookup"
import { ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import { ORDER_BADGE, ORDER_LABEL, orderParams, poLabel } from "./helpers"
import { usePoOrders } from "./hooks"
import { ORDER_FILTERS, ORDER_VIEWS, orderListSchema } from "./list-search"
import PurchaseHeader from "./PurchaseHeader"

// Monitoring Pembelian, one PO each.
export default function OrderList() {
  const list = useListScreen(orderListSchema, "/purchases")
  const { debouncedSearch, filters, itemsPerPage, startIndex } = list
  const params = useMemo(
    () => orderParams(debouncedSearch, filters.view, { limit: itemsPerPage, offset: startIndex }),
    [debouncedSearch, filters, itemsPerPage, startIndex],
  )
  const query = usePoOrders(params)
  const failure = lookupFailure(query)
  const rows = query.data?.rows ?? []
  const totalItems = query.data?.total ?? 0
  usePageWithin(list, query.data?.total)

  const chips = filterChips(
    { term: debouncedSearch, clear: list.clearSearch },
    filters,
    ORDER_FILTERS,
    { view: (v) => `Status: ${v ? ORDER_LABEL[v] : ""}` },
    list.patchFilters,
  )

  return (
    <div className={ui.pageContent}>
      <PurchaseHeader
        title="Monitoring Pembelian"
        hint="Barang yang dibeli untuk tiap PO, beserta statusnya."
        active="purchases"
      />

      <div className="flex items-center gap-4 max-sm:flex-col max-sm:items-stretch">
        <SearchInput
          value={list.search}
          onChange={list.setSearch}
          placeholder="Cari nomor PO atau klien..."
        />
        <select
          aria-label="Status pembelian"
          className={`${ui.fieldInput} font-sans sm:w-[220px]`}
          value={filters.view ?? ""}
          onChange={(e) =>
            list.applyFilters({ view: ORDER_VIEWS.find((v) => v === e.target.value) ?? null })
          }
        >
          <option value="">Semua Status</option>
          {ORDER_VIEWS.map((v) => (
            <option key={v} value={v}>
              {ORDER_LABEL[v]}
            </option>
          ))}
        </select>
      </div>

      <ActiveFilters
        chips={chips}
        onClearAll={() => {
          list.clearSearch()
          list.applyFilters(ORDER_FILTERS)
        }}
      />

      <div className={ui.tableWrap}>
        <table className="w-full min-w-[800px] border-collapse">
          <thead>
            <tr className={ui.theadRow}>
              <th className={ui.thCenter}>No. PO</th>
              <th className={ui.thCenter}>Klien</th>
              <th className={`${ui.thCenter} w-[140px]`}>Tanggal PO</th>
              <th className={`${ui.thCenter} w-[160px]`}>Barang Lengkap</th>
              <th className={`${ui.thCenter} w-[190px]`}>Status</th>
            </tr>
          </thead>
          <tbody>
            {query.isLoading && <TableLoadingRow colSpan={5} />}
            {failure && (
              <tr>
                <td colSpan={5} className={ui.td}>
                  <LoadError message="Gagal memuat daftar pembelian." {...failure} />
                </td>
              </tr>
            )}
            {query.isSuccess && rows.length === 0 && (
              <TableEmptyRow colSpan={5}>
                {emptyListText(list, "Belum ada PO yang perlu pembelian.")}
              </TableEmptyRow>
            )}
            {rows.map((r) => (
              <tr key={r.poId} className={ui.tr}>
                <td className={ui.tdCenter}>
                  <EntityLink kind="poPurchasing" id={r.poId}>
                    {poLabel(r.poNumber)}
                  </EntityLink>
                </td>
                <td className={ui.tdCenter}>{r.clientName}</td>
                <td className={ui.tdCenter}>{formatDate(r.poDate)}</td>
                <td className={ui.tdCenter}>
                  {r.doneCount} dari {r.lineCount}
                </td>
                <td className={ui.tdCenter}>
                  <span className="flex flex-col items-center gap-1">
                    <StatusBadge {...ORDER_BADGE[r.state]}>{r.stateLabel}</StatusBadge>
                    {r.lateCount > 0 && (
                      <span className="text-[12px] font-semibold text-[#9A3412]">
                        {r.lateCount} nota terlambat
                      </span>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pagination
          totalItems={totalItems}
          startIndex={startIndex}
          itemsPerPage={itemsPerPage}
          currentPage={list.currentPage}
          totalPages={list.totalPagesOf(totalItems)}
          resourceLabel="PO"
          onItemsPerPage={list.setItemsPerPage}
          onPage={list.setCurrentPage}
        />
      </div>
    </div>
  )
}
