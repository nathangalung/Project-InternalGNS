import { useMemo, useState } from "react"
import ActiveFilters from "@/components/shared/ActiveFilters"
import EntityLink from "@/components/shared/EntityLink"
import EntityLogo from "@/components/shared/EntityLogo"
import EyeIcon from "@/components/shared/EyeIcon"
import FilterButton from "@/components/shared/FilterButton"
import Pagination from "@/components/shared/Pagination"
import SearchInput from "@/components/shared/SearchInput"
import SortHeader from "@/components/shared/SortHeader"
import StatusBadge from "@/components/shared/StatusBadge"
import StoreLink from "@/components/shared/StoreLink"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { useMe } from "@/features/auth/hooks"
import { useVendors } from "@/features/vendors/hooks"
import { VENDOR_FILTERS, vendorListSchema } from "@/features/vendors/list-search"
import VendorAddModal from "@/features/vendors/VendorAddModal"
import VendorFilter from "@/features/vendors/VendorFilter"
import { filterChips } from "@/lib/filter-chips"
import { statusFilterLabel } from "@/lib/filter-options"
import { formatRupiah } from "@/lib/format"
import { emptyListText } from "@/lib/list-empty"
import { canWriteCatalog, seesCost } from "@/lib/rbac"
import { BADGE_ACTIVE, BADGE_INACTIVE } from "@/lib/status"
import { ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import type { VendorRow } from "@/types/api"

type VendorListProps = {
  onViewDetail?: (id: number) => void
}

export default function VendorList({ onViewDetail }: VendorListProps) {
  const [showAdd, setShowAdd] = useState(false)
  const [showFilter, setShowFilter] = useState(false)
  const { data: me } = useMe()
  const canWrite = canWriteCatalog(me?.role)
  // Total purchase is a cost figure
  const showTotal = seesCost(me?.role)

  const list = useListScreen(vendorListSchema, "/vendors")
  const { debouncedSearch, filters, itemsPerPage, startIndex, sort } = list
  const sorting = { sort, onSort: list.setSort }
  const chips = filterChips(
    { term: debouncedSearch, clear: list.clearSearch },
    filters,
    VENDOR_FILTERS,
    {
      status: (v) => `Status: ${statusFilterLabel(v)}`,
      countryName: (v) => `Alamat: ${v}`,
      minTotal: showTotal ? (v) => `Min Total Pembelian: ${formatRupiah(v)}` : undefined,
    },
    list.patchFilters,
  )
  const clearAllFilters = () => {
    list.clearSearch()
    list.applyFilters(VENDOR_FILTERS)
  }

  // Drop total filters the role cannot see.
  const sortKey = sort && (sort.key !== "totalPurchase" || showTotal) ? sort.key : null
  const queryParams = useMemo(
    () => ({
      q: debouncedSearch || undefined,
      isActive: filters.status === "all" ? undefined : filters.status === "active",
      countryName: filters.countryName || undefined,
      minTotal: showTotal && filters.minTotal ? filters.minTotal : undefined,
      sortBy: sortKey ?? undefined,
      sortDir: sortKey ? sort?.dir : undefined,
      limit: itemsPerPage,
      offset: startIndex,
    }),
    [debouncedSearch, filters, sortKey, sort?.dir, showTotal, itemsPerPage, startIndex],
  )

  const { data, isLoading } = useVendors(queryParams)
  const currentRows = data?.rows ?? []
  const totalItems = data?.total ?? 0
  usePageWithin(list, data?.total)
  const totalPages = list.totalPagesOf(totalItems)

  return (
    <>
      <div className={ui.pageContent}>
        <div className={ui.pageHeader}>
          <h1 className={ui.pageTitle}>Daftar Vendor</h1>
          {canWrite && (
            <div className={ui.pageActions}>
              <button
                className={`${ui.btnPrimary} w-[200px]`}
                type="button"
                onClick={() => setShowAdd(true)}
              >
                <svg
                  width="14"
                  height="14"
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                >
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                Tambah Vendor
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-4">
          <SearchInput
            value={list.search}
            onChange={list.setSearch}
            placeholder="Cari nama atau alamat vendor..."
          />
          <FilterButton onClick={() => setShowFilter(true)} />
        </div>

        <ActiveFilters chips={chips} onClearAll={clearAllFilters} />

        <div className={ui.tableWrap}>
          <table className="w-full border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <SortHeader label="Nama Vendor" sortKey="name" className="w-[240px]" {...sorting} />
                <SortHeader label="Alamat" sortKey="location" className="w-[160px]" {...sorting} />
                <SortHeader label="Status" sortKey="status" className="w-[140px]" {...sorting} />
                {showTotal && (
                  <SortHeader
                    label="Total Pembelian"
                    sortKey="totalPurchase"
                    sort={sort}
                    onSort={list.setSort}
                    first="desc"
                    className="w-[180px]"
                  />
                )}
                <SortHeader
                  label="Jumlah Produk"
                  sortKey="productCount"
                  sort={sort}
                  onSort={list.setSort}
                  first="desc"
                  className="w-[160px]"
                />
                <th className={`${ui.th} w-[80px]`}>Detail</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <TableLoadingRow colSpan={showTotal ? 6 : 5} />}
              {!isLoading && currentRows.length === 0 && (
                <TableEmptyRow colSpan={showTotal ? 6 : 5}>
                  {emptyListText(list, "Belum ada vendor.")}
                </TableEmptyRow>
              )}
              {!isLoading &&
                currentRows.map((v: VendorRow) => {
                  const status = v.isActive ? BADGE_ACTIVE : BADGE_INACTIVE
                  return (
                    <tr key={v.id} className={ui.tr}>
                      <td className={ui.td}>
                        <div className="flex items-center gap-4">
                          <EntityLogo name={v.name} />
                          <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
                            <span className="break-words font-medium text-dark-900">
                              <EntityLink kind="vendor" id={v.id} tone="name">
                                {v.name}
                              </EntityLink>
                            </span>
                            <StoreLink kind="store" labeled url={v.storeUrl} />
                          </span>
                        </div>
                      </td>
                      <td className={`${ui.td} text-dark-900`}>{v.location ?? "-"}</td>
                      <td className={ui.tdCenter}>
                        <StatusBadge bg={status.bg} color={status.color}>
                          {status.label}
                        </StatusBadge>
                      </td>
                      {showTotal && (
                        <td className={`${ui.tdMoney} text-dark-900`}>
                          {formatRupiah(v.totalPurchase, "-")}
                        </td>
                      )}
                      <td className={`${ui.tdCenter} text-dark-900`}>{v.productCount}</td>
                      <td className={ui.tdCenter}>
                        <button
                          type="button"
                          className={ui.iconAction}
                          title="Lihat detail"
                          aria-label={`Lihat detail ${v.name}`}
                          onClick={() => onViewDetail?.(v.id)}
                        >
                          <EyeIcon />
                        </button>
                      </td>
                    </tr>
                  )
                })}
            </tbody>
          </table>

          <Pagination
            totalItems={totalItems}
            startIndex={startIndex}
            itemsPerPage={itemsPerPage}
            currentPage={list.currentPage}
            totalPages={totalPages}
            resourceLabel="Vendor"
            isLoading={isLoading}
            onItemsPerPage={list.setItemsPerPage}
            onPage={list.setCurrentPage}
          />
        </div>
      </div>

      {canWrite && <VendorAddModal open={showAdd} onOpenChange={setShowAdd} />}

      {showFilter && (
        <VendorFilter
          onClose={() => setShowFilter(false)}
          initialValues={filters}
          onApply={list.applyFilters}
          showTotal={showTotal}
        />
      )}
    </>
  )
}
