import { Link } from "@tanstack/react-router"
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
import { useTrailState } from "@/hooks/useNavTrail"
import { filterChips } from "@/lib/filter-chips"
import { formatDate, formatRupiah } from "@/lib/format"
import { emptyListText } from "@/lib/list-empty"
import { canWriteCatalog } from "@/lib/rbac"
import { ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import { PURCHASE_BADGE, PURCHASE_STATUS_LABEL, purchaseParams } from "./helpers"
import { usePurchases } from "./hooks"
import { PURCHASE_FILTERS, purchaseListSchema } from "./list-search"
import PurchaseFilter from "./PurchaseFilter"

// Daftar Pembelian, one nota each.
export default function PurchaseList() {
  const canWrite = canWriteCatalog(useMe().data?.role)
  const trail = useTrailState()
  const [showFilter, setShowFilter] = useState(false)
  const list = useListScreen(purchaseListSchema, "/purchases")
  const { debouncedSearch, filters, sort, itemsPerPage, startIndex } = list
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
        <div className={ui.pageHeader}>
          <div>
            <h1 className={ui.pageTitle}>Daftar Pembelian</h1>
            <p className="m-0 mt-1 text-sm text-dark-500">
              Nota pembelian dari vendor, untuk PO maupun stok.
            </p>
          </div>
          {canWrite && (
            <div className={ui.pageActions}>
              <Link
                to="/purchases/add"
                state={trail}
                className={`${ui.btnPrimary} min-w-[180px] whitespace-nowrap no-underline`}
              >
                Tambah Pembelian
              </Link>
            </div>
          )}
        </div>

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
          <table className="w-full min-w-[860px] border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <SortHeader
                  label="No. Pembelian"
                  sortKey="no"
                  sort={sort}
                  onSort={list.setSort}
                  className="w-[200px]"
                />
                <SortHeader
                  label="Tanggal"
                  sortKey="date"
                  sort={sort}
                  onSort={list.setSort}
                  className="w-[130px]"
                />
                <th className={`${ui.thCenter} w-[200px]`}>Vendor</th>
                <th className={`${ui.thCenter} w-[150px]`}>No. Nota</th>
                <SortHeader
                  label="Total"
                  sortKey="total"
                  sort={sort}
                  onSort={list.setSort}
                  className="w-[160px]"
                />
                <th className={`${ui.thCenter} w-[130px]`}>Status</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <TableLoadingRow colSpan={6} />}
              {!isLoading && rows.length === 0 && (
                <TableEmptyRow colSpan={6}>
                  {emptyListText(list, "Belum ada pembelian.")}
                </TableEmptyRow>
              )}
              {!isLoading &&
                rows.map((r) => (
                  <tr key={r.id} className={ui.tr}>
                    <td className={ui.tdCenter}>
                      <EntityLink kind="purchase" id={r.id}>
                        {r.purchaseNo}
                      </EntityLink>
                    </td>
                    <td className={ui.tdCenter}>{formatDate(r.purchaseDate)}</td>
                    <td className={ui.tdCenter}>
                      <EntityLink kind="vendor" id={r.vendorId} tone="name">
                        {r.vendorName}
                      </EntityLink>
                    </td>
                    <td className={ui.tdCenter}>{r.receiptNo ?? "-"}</td>
                    <td className={`${ui.tdCenter} font-bold text-[#191C1E]`}>
                      {formatRupiah(r.total)}
                    </td>
                    <td className={ui.tdCenter}>
                      <StatusBadge
                        bg={PURCHASE_BADGE[r.status].bg}
                        color={PURCHASE_BADGE[r.status].color}
                      >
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
