import { Link } from "@tanstack/react-router"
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
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { useMe } from "@/features/auth/hooks"
import ClientAdd from "@/features/clients/ClientAdd"
import ClientFilter from "@/features/clients/ClientFilter"
import { useClients } from "@/features/clients/hooks"
import { CLIENT_FILTERS, clientListSchema } from "@/features/clients/list-search"
import { useCountries } from "@/features/countries/hooks"
import { useTrailState } from "@/hooks/useNavTrail"
import { filterChips } from "@/lib/filter-chips"
import { statusFilterLabel } from "@/lib/filter-options"
import { formatRupiah } from "@/lib/format"
import { emptyListText } from "@/lib/list-empty"
import { editsClients, seesSelling } from "@/lib/rbac"
import { BADGE_ACTIVE, BADGE_INACTIVE } from "@/lib/status"
import { ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import type { ClientRow } from "@/types/api"

export default function ClientList() {
  const trail = useTrailState()
  const role = useMe().data?.role
  // Total is a selling figure
  const showTotal = seesSelling(role)
  const canAdd = editsClients(role)
  const { data: countriesData } = useCountries()

  const [showAdd, setShowAdd] = useState(false)
  const [showFilter, setShowFilter] = useState(false)

  const list = useListScreen(clientListSchema, "/clients")
  const { debouncedSearch, filters, itemsPerPage, startIndex, sort } = list
  const sorting = { sort, onSort: list.setSort }
  // A hidden total sorts nothing
  const sortKey = sort && (sort.key !== "totalPurchase" || showTotal) ? sort.key : undefined

  // Drop total filters the role cannot see.
  const queryParams = useMemo(
    () => ({
      q: debouncedSearch || undefined,
      isActive: filters.status === "all" ? undefined : filters.status === "active",
      countryCode: filters.countryCode || undefined,
      minTotal: showTotal && filters.minTotal ? filters.minTotal : undefined,
      sortBy: sortKey,
      sortDir: sortKey && sort?.dir,
      limit: itemsPerPage,
      offset: startIndex,
    }),
    [debouncedSearch, filters, sortKey, sort?.dir, itemsPerPage, startIndex, showTotal],
  )

  const { data: clientsData, isLoading } = useClients(queryParams)
  const currentRows = clientsData?.rows ?? []
  const totalItems = clientsData?.total ?? 0
  usePageWithin(list, clientsData?.total)

  const countryOf = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of countriesData ?? []) map.set(c.code, c.name)
    return (code: string) => map.get(code) ?? code
  }, [countriesData])

  const chips = useMemo(
    () =>
      filterChips(
        { term: debouncedSearch, clear: list.clearSearch },
        filters,
        CLIENT_FILTERS,
        {
          status: (v) => `Status: ${statusFilterLabel(v)}`,
          countryCode: (v) => `Negara: ${countryOf(v)}`,
          minTotal: showTotal ? (v) => `Min Total Pembelian: ${formatRupiah(v)}` : undefined,
        },
        list.patchFilters,
      ),
    [debouncedSearch, filters, countryOf, showTotal, list.clearSearch, list.patchFilters],
  )
  const clearAllFilters = () => {
    list.clearSearch()
    list.applyFilters(CLIENT_FILTERS)
  }

  const totalPages = list.totalPagesOf(totalItems)

  return (
    <>
      <div className={ui.pageContent}>
        <div className={ui.pageHeader}>
          <h1 className={ui.pageTitle}>Daftar Klien</h1>
          <div className={ui.pageActions}>
            {canAdd && (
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
                Tambah Klien
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-4">
          <SearchInput
            value={list.search}
            onChange={list.setSearch}
            placeholder="Cari nama klien..."
          />
          <FilterButton onClick={() => setShowFilter(true)} />
        </div>

        <ActiveFilters chips={chips} onClearAll={clearAllFilters} />

        <div className={ui.tableWrap}>
          <table className="w-full border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <SortHeader label="Nama Klien" sortKey="name" className="w-[240px]" {...sorting} />
                <SortHeader label="Negara" sortKey="country" className="w-[160px]" {...sorting} />
                <SortHeader label="Status" sortKey="status" className="w-[140px]" {...sorting} />
                {showTotal && (
                  <SortHeader
                    label="Total Pembelian"
                    sortKey="totalPurchase"
                    first="desc"
                    className="w-[180px]"
                    {...sorting}
                  />
                )}
                <SortHeader
                  label="Jumlah Quotation"
                  sortKey="quotationCount"
                  first="desc"
                  className="w-[160px]"
                  {...sorting}
                />
                <th className={`${ui.th} w-[80px]`}>Detail</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <TableLoadingRow colSpan={showTotal ? 6 : 5} />}
              {!isLoading && currentRows.length === 0 && (
                <TableEmptyRow colSpan={showTotal ? 6 : 5}>
                  {emptyListText(list, "Belum ada klien.")}
                </TableEmptyRow>
              )}
              {!isLoading &&
                currentRows.map((c: ClientRow) => {
                  const status = c.isActive ? BADGE_ACTIVE : BADGE_INACTIVE
                  return (
                    <tr key={c.id} className={ui.tr}>
                      <td className={ui.td}>
                        <div className="flex items-center gap-4">
                          <EntityLogo name={c.name} />
                          <span className="min-w-0 flex-1 break-words font-medium text-dark-900">
                            <EntityLink kind="client" id={c.id} tone="name">
                              {c.name}
                            </EntityLink>
                          </span>
                        </div>
                      </td>
                      <td className={`${ui.td} text-dark-900`}>{countryOf(c.countryCode)}</td>
                      <td className={ui.tdCenter}>
                        <StatusBadge bg={status.bg} color={status.color}>
                          {status.label}
                        </StatusBadge>
                      </td>
                      {showTotal && (
                        <td className={`${ui.tdMoney} text-dark-900`}>
                          {formatRupiah(c.totalPurchase, "-")}
                        </td>
                      )}
                      <td className={`${ui.tdCenter} text-dark-900`}>{c.quotationCount}</td>
                      <td className={ui.tdCenter}>
                        <Link
                          to="/clients/$id"
                          params={{ id: String(c.id) }}
                          state={trail}
                          className={ui.iconAction}
                          title="Lihat detail"
                          aria-label={`Lihat detail ${c.name}`}
                        >
                          <EyeIcon />
                        </Link>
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
            resourceLabel="Klien"
            isLoading={isLoading}
            onItemsPerPage={list.setItemsPerPage}
            onPage={list.setCurrentPage}
          />
        </div>
      </div>

      <ClientAdd open={showAdd} onOpenChange={setShowAdd} />

      {showFilter && (
        <ClientFilter
          onClose={() => setShowFilter(false)}
          initialValues={filters}
          onApply={list.applyFilters}
          showTotal={showTotal}
        />
      )}
    </>
  )
}
