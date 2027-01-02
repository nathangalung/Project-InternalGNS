import { useMemo, useState } from "react"
import ActiveFilters from "@/components/shared/ActiveFilters"
import EntityLink from "@/components/shared/EntityLink"
import EyeIcon from "@/components/shared/EyeIcon"
import FilterButton from "@/components/shared/FilterButton"
import Pagination from "@/components/shared/Pagination"
import SearchInput from "@/components/shared/SearchInput"
import SortHeader from "@/components/shared/SortHeader"
import StatusBadge from "@/components/shared/StatusBadge"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { useMe } from "@/features/auth/hooks"
import { type CatalogRow, catalogRowsFromHits, catalogSource } from "@/features/items/catalogSearch"
import { useItemSearch, useItems } from "@/features/items/hooks"
import { PRODUCT_FILTERS, productListSchema } from "@/features/items/list-search"
import ProductCreateModal from "@/features/items/ProductCreateModal"
import ProductFilter from "@/features/items/ProductFilter"
import ProductThumb from "@/features/items/ProductThumb"
import { useUnits } from "@/features/units/hooks"
import { resolveUnit, unitIndex } from "@/features/units/match"
import { type BadgeTone, TONE } from "@/lib/badge-tone"
import { filterChips } from "@/lib/filter-chips"
import { statusFilterLabel } from "@/lib/filter-options"
import { impaLabel } from "@/lib/impa"
import { emptyListText } from "@/lib/list-empty"
import { canWriteCatalog } from "@/lib/rbac"
import { BADGE_ACTIVE, BADGE_INACTIVE } from "@/lib/status"
import { ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import type { ItemSearchTier } from "@/types/api"

type ProductListProps = {
  onViewDetail?: (id: number) => void
}

// Inline tier badge labels.
const TIER_BADGE: Record<ItemSearchTier, BadgeTone & { label: string }> = {
  ITEM_AUTO: { label: "Cocok", ...TONE.green },
  VENDOR_OFFER: { label: "Vendor", ...TONE.blue },
  ITEM_SUGGESTED: { label: "Mirip", ...TONE.amber },
  REQUEST_HISTORY: { label: "Riwayat", ...TONE.blue },
  ITEM_FUZZY: { label: "Mungkin", ...TONE.gray },
}

export default function ProductList({ onViewDetail }: ProductListProps) {
  const { data: unitsData } = useUnits()
  const { data: me } = useMe()
  const canWrite = canWriteCatalog(me?.role)

  const [showAdd, setShowAdd] = useState(false)
  const [showFilter, setShowFilter] = useState(false)

  const list = useListScreen(productListSchema, "/products")
  const { debouncedSearch, filters, itemsPerPage, startIndex, sort } = list
  const sorting = { sort, onSort: list.setSort }
  const chips = filterChips(
    { term: debouncedSearch, clear: list.clearSearch },
    filters,
    PRODUCT_FILTERS,
    {
      status: (v) => `Status: ${statusFilterLabel(v)}`,
      unitCode: (v) => `Satuan: ${v}`,
    },
    list.patchFilters,
  )
  const clearAllFilters = () => {
    list.clearSearch()
    list.applyFilters(PRODUCT_FILTERS)
  }
  const source = catalogSource(list.search, debouncedSearch)
  const isSearchActive = source === "search"

  const unitByText = useMemo(() => unitIndex(unitsData), [unitsData])

  const unitId = filters.unitCode ? resolveUnit(unitByText, filters.unitCode)?.id : undefined

  const listParams = useMemo(() => {
    const out: Parameters<typeof useItems>[0] = {
      limit: itemsPerPage,
      offset: startIndex,
      sortBy: sort?.key,
      sortDir: sort?.dir,
    }
    if (filters.status === "active") out.isActive = true
    if (filters.status === "inactive") out.isActive = false
    if (unitId !== undefined) out.unitId = unitId
    return out
  }, [filters.status, itemsPerPage, startIndex, unitId, sort])

  const filterActive = filters.status === "active"
  const filterInactive = filters.status === "inactive"
  const filterIsActive = filterActive ? true : filterInactive ? false : undefined

  // Skipped while searching, search supplies rows.
  const { data: listData, isLoading: itemsLoading } = useItems(listParams, {
    enabled: debouncedSearch.length === 0,
  })
  const { data: searchData, isFetching: searchLoading } = useItemSearch(debouncedSearch, {
    minScore: 0.3,
    limit: itemsPerPage,
    offset: startIndex,
    isActive: filterIsActive,
    unitId,
    sortBy: sort?.key,
    sortDir: sort?.dir,
  })
  const tierById = useMemo(() => {
    const m = new Map<number, ItemSearchTier>()
    for (const h of searchData?.hits ?? []) m.set(h.id, h.tier)
    return m
  }, [searchData])
  const isLoading = source === "pending" || (isSearchActive ? searchLoading : itemsLoading)

  const unitOf = useMemo(() => {
    const map = new Map<number, string>()
    for (const u of unitsData ?? []) map.set(u.id, u.code)
    return (id?: number) => (id !== undefined ? (map.get(id) ?? "-") : "-")
  }, [unitsData])

  const total = isSearchActive ? searchData?.total : listData?.total
  const totalItems = total ?? 0
  usePageWithin(list, total)
  const totalPages = list.totalPagesOf(totalItems)
  const currentRows: CatalogRow[] = isSearchActive
    ? catalogRowsFromHits(searchData?.hits ?? [])
    : (listData?.rows ?? [])

  return (
    <>
      <div className={ui.pageContent}>
        <div className={ui.pageHeader}>
          <h1 className={ui.pageTitle}>Produk & Jasa</h1>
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
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                Tambah Produk
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-4">
          <SearchInput
            value={list.search}
            onChange={list.setSearch}
            placeholder="Cari kode IMPA atau nama produk..."
          />
          <FilterButton onClick={() => setShowFilter(true)} />
        </div>

        <ActiveFilters chips={chips} onClearAll={clearAllFilters} />

        <div className={ui.tableWrap}>
          <table className="w-full border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <SortHeader
                  label="Kode IMPA"
                  sortKey="impaCode"
                  className="w-[110px]"
                  {...sorting}
                />
                <SortHeader
                  label="Nama Produk"
                  sortKey="name"
                  className="min-w-[240px]"
                  {...sorting}
                />
                <SortHeader label="Satuan" sortKey="unit" className="w-[140px]" {...sorting} />
                <SortHeader label="Status" sortKey="status" className="w-[160px]" {...sorting} />
                <th className={`${ui.th} w-[80px]`}>Detail</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <TableLoadingRow colSpan={5} />}
              {!isLoading && currentRows.length === 0 && (
                <TableEmptyRow colSpan={5}>
                  {emptyListText(list, "Belum ada produk.")}
                </TableEmptyRow>
              )}
              {!isLoading &&
                currentRows.map((it) => {
                  const status = it.isActive ? BADGE_ACTIVE : BADGE_INACTIVE
                  const tier = isSearchActive ? tierById.get(it.id) : undefined
                  const tierBadge = tier ? TIER_BADGE[tier] : undefined
                  return (
                    <tr key={it.id} className={ui.tr}>
                      <td className={`${ui.tdCenter} tabular-nums`}>{impaLabel(it.impaCode)}</td>
                      <td className={ui.td}>
                        <div className="flex items-center gap-4">
                          <ProductThumb
                            id={it.id}
                            name={it.name}
                            imageObjectKey={it.imageObjectKey}
                          />
                          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 break-words font-medium text-dark-900">
                            <EntityLink kind="product" id={it.id} tone="name">
                              {it.name}
                            </EntityLink>
                            {tierBadge && (
                              <StatusBadge bg={tierBadge.bg} color={tierBadge.color}>
                                {tierBadge.label}
                              </StatusBadge>
                            )}
                          </span>
                        </div>
                      </td>
                      <td className={`${ui.tdCenter}`}>{unitOf(it.defaultUnitId)}</td>
                      <td className={ui.tdCenter}>
                        <StatusBadge bg={status.bg} color={status.color}>
                          {status.label}
                        </StatusBadge>
                      </td>
                      <td className={ui.tdCenter}>
                        <button
                          type="button"
                          className={ui.iconAction}
                          title="Lihat detail"
                          aria-label={`Lihat detail ${it.name}`}
                          onClick={() => onViewDetail?.(it.id)}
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
            resourceLabel="Produk"
            onItemsPerPage={list.setItemsPerPage}
            onPage={list.setCurrentPage}
            isLoading={isLoading}
          />
        </div>
      </div>

      <ProductCreateModal open={showAdd} onOpenChange={setShowAdd} />

      {showFilter && (
        <ProductFilter
          onClose={() => setShowFilter(false)}
          initialValues={filters}
          onApply={list.applyFilters}
        />
      )}
    </>
  )
}
