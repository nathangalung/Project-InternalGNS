import { useMemo } from "react"
import ActiveFilters from "@/components/shared/ActiveFilters"
import EntityLink from "@/components/shared/EntityLink"
import LoadError from "@/components/shared/LoadError"
import Pagination from "@/components/shared/Pagination"
import SearchInput from "@/components/shared/SearchInput"
import SortHeader from "@/components/shared/SortHeader"
import StatusBadge from "@/components/shared/StatusBadge"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { filterChips } from "@/lib/filter-chips"
import { formatDate } from "@/lib/format"
import { emptyListText } from "@/lib/list-empty"
import { lookupFailure } from "@/lib/lookup"
import { ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import { usePoProgress } from "./hooks"
import {
  PO_PROGRESS_FILTERS,
  PO_PROGRESS_VIEWS,
  poProgressListSchema,
  poProgressParams,
} from "./list-search"
import PurchaseHeader from "./PurchaseHeader"
import { poLabel } from "./purchaseNeeds"
import { PO_PROGRESS_BADGE, PO_PROGRESS_LABEL } from "./purchaseStatus"

// Monitoring Pembelian, a row per PO.
export default function PoProgressList() {
  const list = useListScreen(poProgressListSchema, "/purchases")
  const { debouncedSearch, filters, itemsPerPage, startIndex, sort } = list
  const sorting = { sort, onSort: list.setSort }
  const params = useMemo(
    () =>
      poProgressParams(debouncedSearch, filters.view, sort, {
        limit: itemsPerPage,
        offset: startIndex,
      }),
    [debouncedSearch, filters, sort, itemsPerPage, startIndex],
  )
  const query = usePoProgress(params)
  const failure = lookupFailure(query)
  const rows = query.data?.rows ?? []
  const totalItems = query.data?.total ?? 0
  usePageWithin(list, query.data?.total)

  const chips = filterChips(
    { term: debouncedSearch, clear: list.clearSearch },
    filters,
    PO_PROGRESS_FILTERS,
    { view: (v) => `Status: ${v ? PO_PROGRESS_LABEL[v] : ""}` },
    list.patchFilters,
  )

  return (
    <div className={ui.pageContent}>
      <PurchaseHeader title="Monitoring Pembelian" active="purchases" />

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
            list.applyFilters({ view: PO_PROGRESS_VIEWS.find((v) => v === e.target.value) ?? null })
          }
        >
          <option value="">Semua Status</option>
          {PO_PROGRESS_VIEWS.map((v) => (
            <option key={v} value={v}>
              {PO_PROGRESS_LABEL[v]}
            </option>
          ))}
        </select>
      </div>

      <ActiveFilters
        chips={chips}
        onClearAll={() => {
          list.clearSearch()
          list.applyFilters(PO_PROGRESS_FILTERS)
        }}
      />

      <div className={ui.tableWrap}>
        <table className="w-full min-w-[800px] border-collapse">
          <thead>
            <tr className={ui.theadRow}>
              <SortHeader label="No. PO" sortKey="no" {...sorting} />
              <SortHeader label="Klien" sortKey="client" {...sorting} />
              <SortHeader
                label="Tanggal PO"
                sortKey="date"
                first="desc"
                className="w-[140px]"
                {...sorting}
              />
              <SortHeader
                label="Barang Lengkap"
                sortKey="done"
                className="w-[160px]"
                {...sorting}
              />
              <SortHeader label="Status" sortKey="status" className="w-[190px]" {...sorting} />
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
                <td className={ui.td}>
                  <EntityLink kind="poPurchasing" id={r.poId}>
                    {poLabel(r.poNumber)}
                  </EntityLink>
                </td>
                <td className={ui.td}>{r.clientName}</td>
                <td className={`${ui.tdCenter} whitespace-nowrap`}>{formatDate(r.poDate)}</td>
                <td className={ui.tdCenter}>
                  {r.doneCount} dari {r.lineCount}
                  {r.needCount > 0 && (
                    <span className="block text-[13px] text-dark-500">
                      {r.needCount} belum dipesan
                    </span>
                  )}
                </td>
                <td className={ui.tdCenter}>
                  <span className="flex flex-col items-center gap-1">
                    <StatusBadge {...PO_PROGRESS_BADGE[r.state]}>{r.stateLabel}</StatusBadge>
                    {r.lateCount > 0 && (
                      <span className="text-[13px] font-semibold text-orange-800">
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
