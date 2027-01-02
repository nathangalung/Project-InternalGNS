import { Link } from "@tanstack/react-router"
import { useMemo, useState } from "react"
import ActiveFilters from "@/components/shared/ActiveFilters"
import Pagination from "@/components/shared/Pagination"
import SearchInput from "@/components/shared/SearchInput"
import SortHeader from "@/components/shared/SortHeader"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { useMe } from "@/features/auth/hooks"
import { useTrailState } from "@/hooks/useNavTrail"
import { filterChips } from "@/lib/filter-chips"
import { formatDate, formatNumber, formatRupiah, PENDING_FIGURE } from "@/lib/format"
import { emptyListText } from "@/lib/list-empty"
import { canWriteCatalog } from "@/lib/rbac"
import { ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import type { StockBalance } from "@/types/api"
import AdjustModal from "./AdjustModal"
import { useStockList, useStockSummary } from "./hooks"
import { STOCK_FILTERS, stockListSchema, stockParams } from "./list-search"
import OpeningStockModal from "./OpeningStockModal"

// Stok Barang, a row per balance.
export default function StockList() {
  const canWrite = canWriteCatalog(useMe().data?.role)
  const trail = useTrailState()
  const [opening, setOpening] = useState(false)
  const [adjusting, setAdjusting] = useState<StockBalance | null>(null)
  const list = useListScreen(stockListSchema, "/stock")
  const { debouncedSearch, filters, sort, itemsPerPage, startIndex } = list
  const sorting = { sort, onSort: list.setSort }
  const filterParams = useMemo(
    () => stockParams(debouncedSearch, filters, null),
    [debouncedSearch, filters],
  )
  const pageParams = useMemo(
    () => stockParams(debouncedSearch, filters, sort, { limit: itemsPerPage, offset: startIndex }),
    [debouncedSearch, filters, sort, itemsPerPage, startIndex],
  )
  const { data, isLoading } = useStockList(pageParams)
  const { data: summary } = useStockSummary(filterParams)
  const rows = data?.rows ?? []
  const totalItems = data?.total ?? 0
  usePageWithin(list, data?.total)
  const cols = canWrite ? 7 : 6

  const chips = filterChips(
    { term: debouncedSearch, clear: list.clearSearch },
    filters,
    STOCK_FILTERS,
    { showEmpty: () => "Termasuk stok kosong" },
    list.patchFilters,
  )

  return (
    <>
      <div className={ui.pageContent}>
        <div className={ui.pageHeader}>
          <div>
            <h1 className={ui.pageTitle}>Stok Barang</h1>
            {canWrite && (
              <p className="m-0 mt-1 text-sm text-dark-600">
                Untuk memakai stok di sebuah PO, buka{" "}
                <Link to="/purchase-needs" className={ui.entityLink}>
                  Tambah Pembelian
                </Link>
                .
              </p>
            )}
          </div>
          {canWrite && (
            <div className={ui.pageActions}>
              <button
                type="button"
                className={`${ui.btnPrimary} whitespace-nowrap`}
                onClick={() => setOpening(true)}
              >
                Stok Awal
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <SearchInput
            value={list.search}
            onChange={list.setSearch}
            placeholder="Cari produk atau kode IMPA..."
          />
          <label className="inline-flex items-center gap-2 text-sm text-dark-900 max-sm:w-full">
            <input
              type="checkbox"
              className={`h-4 w-4 ${ui.focusRing}`}
              checked={filters.showEmpty}
              onChange={(e) => list.applyFilters({ showEmpty: e.target.checked })}
            />
            Tampilkan Stok Kosong
          </label>
        </div>

        <ActiveFilters
          chips={chips}
          onClearAll={() => {
            list.clearSearch()
            list.applyFilters(STOCK_FILTERS)
          }}
        />

        <p className="m-0 text-sm text-dark-600">
          Total Nilai Stok{" "}
          <span className="text-base font-semibold tabular-nums text-dark-900">
            {summary ? formatRupiah(summary.totalValue) : PENDING_FIGURE}
          </span>
        </p>

        <div className={ui.tableWrap}>
          <table className="w-full min-w-[900px] border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <SortHeader
                  label="Produk"
                  sortKey="name"
                  sort={sort}
                  onSort={list.setSort}
                  className="w-[280px]"
                />
                <SortHeader label="Satuan" sortKey="unit" className="w-[90px]" {...sorting} />
                <SortHeader
                  label="Jumlah"
                  sortKey="qty"
                  sort={sort}
                  onSort={list.setSort}
                  className="w-[110px]"
                />
                <SortHeader
                  label="Harga Rata-Rata"
                  sortKey="avgCost"
                  first="desc"
                  className="w-[150px]"
                  {...sorting}
                />
                <SortHeader
                  label="Nilai Stok"
                  sortKey="value"
                  sort={sort}
                  onSort={list.setSort}
                  className="w-[160px]"
                />
                <SortHeader
                  label="Terakhir Berubah"
                  sortKey="lastMoved"
                  first="desc"
                  className="w-[140px]"
                  {...sorting}
                />
                {canWrite && <th className={`${ui.th} w-[110px]`}>Sesuaikan</th>}
              </tr>
            </thead>
            <tbody>
              {isLoading && <TableLoadingRow colSpan={cols} />}
              {!isLoading && rows.length === 0 && (
                <TableEmptyRow colSpan={cols}>
                  {emptyListText(list, "Belum ada stok.")}
                </TableEmptyRow>
              )}
              {!isLoading &&
                rows.map((b) => (
                  <tr key={`${b.itemId}-${b.unitId}`} className={ui.tr}>
                    <td className={ui.td}>
                      <Link
                        to="/stock/$itemId/$unitId"
                        params={{ itemId: String(b.itemId), unitId: String(b.unitId) }}
                        state={trail}
                        className={ui.entityLink}
                      >
                        {b.itemCode ? `${b.itemCode} - ${b.itemName}` : b.itemName}
                      </Link>
                    </td>
                    <td className={ui.tdCenter}>{b.unitCode}</td>
                    <td className={`${ui.tdCenter} font-semibold text-dark-900`}>
                      {formatNumber(b.qty)}
                    </td>
                    <td className={ui.tdMoney}>{b.avgCost ? formatRupiah(b.avgCost) : "-"}</td>
                    <td className={ui.tdMoney}>{formatRupiah(b.value)}</td>
                    <td className={`${ui.tdCenter} whitespace-nowrap`}>
                      {formatDate(b.lastMovedAt)}
                    </td>
                    {canWrite && (
                      <td className={ui.tdCenter}>
                        <button
                          type="button"
                          className={`rounded-sm text-sm font-semibold text-primary-700 hover:underline ${ui.focusRing}`}
                          aria-label={`Sesuaikan ${b.itemName} ${b.unitCode}`}
                          onClick={() => setAdjusting(b)}
                        >
                          Sesuaikan
                        </button>
                      </td>
                    )}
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
            resourceLabel="Produk"
            onItemsPerPage={list.setItemsPerPage}
            onPage={list.setCurrentPage}
          />
        </div>
      </div>

      {opening && <OpeningStockModal onClose={() => setOpening(false)} />}
      {adjusting && <AdjustModal balance={adjusting} onClose={() => setAdjusting(null)} />}
    </>
  )
}
