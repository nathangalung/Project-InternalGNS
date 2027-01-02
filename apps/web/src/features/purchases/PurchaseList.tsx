import { useMemo, useState } from "react"
import ActiveFilters from "@/components/shared/ActiveFilters"
import EntityLink from "@/components/shared/EntityLink"
import FilterButton from "@/components/shared/FilterButton"
import Pagination from "@/components/shared/Pagination"
import SearchInput from "@/components/shared/SearchInput"
import SortHeader from "@/components/shared/SortHeader"
import StatusBadge from "@/components/shared/StatusBadge"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { useMe } from "@/features/auth/hooks"
import { useVendor } from "@/features/vendors/hooks"
import { filterChips } from "@/lib/filter-chips"
import { formatDate, formatRupiah } from "@/lib/format"
import { emptyListText } from "@/lib/list-empty"
import { canWriteCatalog } from "@/lib/rbac"
import { ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import { usePurchases } from "./hooks"
import { PURCHASE_FILTERS, purchaseListSchema, purchaseParams } from "./list-search"
import PurchaseFilter from "./PurchaseFilter"
import PurchaseHeader from "./PurchaseHeader"
import {
  missingReceipt,
  PURCHASE_BADGE,
  PURCHASE_STATUS_LABEL,
  purchaseView,
} from "./purchaseStatus"
import ReceiptFile from "./ReceiptFile"

// Per Nota, stock notas included.
export default function PurchaseList() {
  const [showFilter, setShowFilter] = useState(false)
  const canWrite = canWriteCatalog(useMe().data?.role)
  const list = useListScreen(purchaseListSchema, "/purchases/receipts")
  const { debouncedSearch, filters, sort, itemsPerPage, startIndex } = list
  const sorting = { sort, onSort: list.setSort }
  const params = useMemo(
    () =>
      purchaseParams(debouncedSearch, filters, sort, { limit: itemsPerPage, offset: startIndex }),
    [debouncedSearch, filters, sort, itemsPerPage, startIndex],
  )
  const { data, isLoading } = usePurchases(params)
  const vendor = useVendor(filters.vendorId ?? undefined).data
  const rows = data?.rows ?? []
  const totalItems = data?.total ?? 0
  usePageWithin(list, data?.total)

  const chips = filterChips(
    { term: debouncedSearch, clear: list.clearSearch },
    filters,
    PURCHASE_FILTERS,
    {
      vendorId: () => `Vendor: ${vendor?.name ?? "terpilih"}`,
      dateFrom: (v) => `Dari: ${formatDate(v)}`,
      dateTo: (v) => `Sampai: ${formatDate(v)}`,
      noFile: () => "Belum Ada Berkas Nota",
    },
    list.patchFilters,
  )
  if (filters.statuses.length > 0) {
    chips.push({
      key: "statuses",
      label: `Status: ${filters.statuses.map((s) => PURCHASE_STATUS_LABEL[s]).join(", ")}`,
      onRemove: () => list.patchFilters((p) => ({ ...p, statuses: [] })),
    })
  }

  return (
    <>
      <div className={ui.pageContent}>
        <PurchaseHeader title="Catatan Pembelian" active="purchase-receipts" />

        <div className="flex items-center gap-4">
          <SearchInput
            value={list.search}
            onChange={list.setSearch}
            placeholder="Cari nomor, nota, vendor, atau produk..."
          />
          <FilterButton onClick={() => setShowFilter(true)} />
        </div>

        <ActiveFilters
          chips={chips}
          onClearAll={() => {
            list.clearSearch()
            list.applyFilters(PURCHASE_FILTERS)
          }}
        />

        <div className={ui.tableWrap}>
          <table className="w-full min-w-[980px] border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <SortHeader
                  label="No. Pembelian"
                  sortKey="no"
                  sort={sort}
                  onSort={list.setSort}
                  className="w-[230px]"
                />
                <SortHeader
                  label="Tanggal"
                  sortKey="date"
                  sort={sort}
                  onSort={list.setSort}
                  className="w-[130px]"
                />
                <SortHeader label="Vendor" sortKey="vendor" className="w-[200px]" {...sorting} />
                <SortHeader
                  label="Perkiraan Tiba"
                  sortKey="expected"
                  className="w-[140px]"
                  {...sorting}
                />
                <SortHeader label="No. Nota" sortKey="receipt" className="w-[150px]" {...sorting} />
                <SortHeader
                  label="Total"
                  sortKey="total"
                  sort={sort}
                  onSort={list.setSort}
                  className="w-[160px]"
                />
                <SortHeader label="Status" sortKey="status" className="w-[130px]" {...sorting} />
              </tr>
            </thead>
            <tbody>
              {isLoading && <TableLoadingRow colSpan={7} />}
              {!isLoading && rows.length === 0 && (
                <TableEmptyRow colSpan={7}>
                  {emptyListText(list, "Belum ada pembelian.")}
                </TableEmptyRow>
              )}
              {!isLoading &&
                rows.map((r) => (
                  <tr key={r.id} className={ui.tr}>
                    <td className={`${ui.td} whitespace-nowrap`}>
                      <EntityLink kind="purchase" id={r.id}>
                        {r.purchaseNo}
                      </EntityLink>
                    </td>
                    <td className={`${ui.tdCenter} whitespace-nowrap`}>
                      {formatDate(r.purchaseDate)}
                    </td>
                    <td className={ui.td}>
                      <EntityLink kind="vendor" id={r.vendorId} tone="name">
                        {r.vendorName}
                      </EntityLink>
                    </td>
                    <td className={`${ui.tdCenter} whitespace-nowrap`}>
                      {r.expectedDate ? formatDate(r.expectedDate) : "-"}
                    </td>
                    <td className={ui.td}>
                      <span className="flex flex-col items-start gap-1">
                        {r.receiptNo ?? "-"}
                        {(r.receiptObjectKey || missingReceipt(r)) && (
                          <ReceiptFile p={r} canWrite={canWrite} />
                        )}
                      </span>
                    </td>
                    <td className={`${ui.tdMoney} font-semibold text-dark-900`}>
                      {formatRupiah(r.total)}
                    </td>
                    <td className={ui.tdCenter}>
                      <StatusBadge {...PURCHASE_BADGE[purchaseView(r)]}>
                        {r.statusLabel}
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
            currentPage={list.currentPage}
            totalPages={list.totalPagesOf(totalItems)}
            resourceLabel="Pembelian"
            onItemsPerPage={list.setItemsPerPage}
            onPage={list.setCurrentPage}
          />
        </div>
      </div>

      {showFilter && (
        <PurchaseFilter
          initialValues={filters}
          vendorName={vendor?.name}
          onApply={(f) => list.applyFilters(f)}
          onClose={() => setShowFilter(false)}
        />
      )}
    </>
  )
}
