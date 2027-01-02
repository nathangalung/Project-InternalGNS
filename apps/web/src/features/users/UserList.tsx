import { Link } from "@tanstack/react-router"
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
import { useUsers } from "@/features/users/hooks"
import { ROLE_LABEL } from "@/features/users/roles"
import { useTrailState } from "@/hooks/useNavTrail"
import { TONE } from "@/lib/badge-tone"
import { filterChips } from "@/lib/filter-chips"
import { statusFilterLabel } from "@/lib/filter-options"
import { formatDateShort } from "@/lib/format"
import { emptyListText } from "@/lib/list-empty"
import { BADGE_ACTIVE, BADGE_INACTIVE } from "@/lib/status"
import { ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import type { Role } from "@/types/api"
import { USER_FILTERS, userListSchema } from "./list-search"
import UserAddModal from "./UserAddModal"
import UserFilter from "./UserFilter"

const ROLE_BADGE: Record<Role, { bg: string; color: string }> = {
  superadmin: TONE.navy,
  operational: TONE.amber,
  operational_input: TONE.amber,
  finance: TONE.blue,
  finance_input: TONE.teal,
}

export default function UserList() {
  const trail = useTrailState()
  const [showFilter, setShowFilter] = useState(false)
  const [showAdd, setShowAdd] = useState(false)

  const list = useListScreen(userListSchema, "/users")
  const { debouncedSearch, filters, itemsPerPage, startIndex } = list
  // Schema default sort, never null
  const sort = list.sort ?? { key: "createdAt", dir: "desc" }
  const sorting = { sort, onSort: list.setSort }
  const chips = filterChips(
    { term: debouncedSearch, clear: list.clearSearch },
    filters,
    USER_FILTERS,
    {
      role: (v) => `Peran: ${v === "all" ? "Semua" : ROLE_LABEL[v]}`,
      status: (v) => `Status: ${statusFilterLabel(v)}`,
    },
    list.patchFilters,
  )
  const clearAllFilters = () => {
    list.clearSearch()
    list.applyFilters(USER_FILTERS)
  }

  const queryParams = useMemo(
    () => ({
      q: debouncedSearch || undefined,
      role: filters.role === "all" ? undefined : (filters.role as Role),
      isActive: filters.status === "all" ? undefined : filters.status === "active",
      sortBy: sort.key,
      sortDir: sort.dir,
      limit: itemsPerPage,
      offset: startIndex,
    }),
    [debouncedSearch, filters, sort.key, sort.dir, itemsPerPage, startIndex],
  )

  const { data: usersData, isLoading } = useUsers(queryParams)
  const currentRows = usersData?.rows ?? []
  const totalItems = usersData?.total ?? 0
  usePageWithin(list, usersData?.total)
  const totalPages = list.totalPagesOf(totalItems)

  return (
    <>
      <div className={ui.pageContent}>
        <div className={ui.pageHeader}>
          <h1 className={ui.pageTitle}>Manajemen Pengguna</h1>
          <div className={ui.pageActions}>
            <button
              className={`${ui.btnPrimary} w-[200px]`}
              type="button"
              onClick={() => setShowAdd(true)}
            >
              <svg
                aria-hidden="true"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
              >
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              Tambah Pengguna
            </button>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <SearchInput
            value={list.search}
            onChange={list.setSearch}
            placeholder="Cari nama atau email..."
          />
          <FilterButton onClick={() => setShowFilter(true)} />
        </div>

        <ActiveFilters chips={chips} onClearAll={clearAllFilters} />

        <div className={ui.tableWrap}>
          <table className="w-full border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <SortHeader
                  label="Nama Pengguna"
                  sortKey="name"
                  sort={sort}
                  onSort={list.setSort}
                  className="w-[200px]"
                />
                <SortHeader label="Email" sortKey="email" className="w-[220px]" {...sorting} />
                <SortHeader label="Peran" sortKey="role" className="w-[140px]" {...sorting} />
                <SortHeader label="Status" sortKey="status" className="w-[140px]" {...sorting} />
                <SortHeader
                  label="Tanggal Pembuatan"
                  sortKey="createdAt"
                  sort={sort}
                  onSort={list.setSort}
                  className="w-[160px]"
                />
                <th className={`${ui.th} w-[80px]`}>Detail</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <TableLoadingRow colSpan={6} />}
              {!isLoading && currentRows.length === 0 && (
                <TableEmptyRow colSpan={6}>
                  {emptyListText(list, "Belum ada pengguna.")}
                </TableEmptyRow>
              )}
              {!isLoading &&
                currentRows.map((u) => {
                  const role = ROLE_BADGE[u.role]
                  const status = u.isActive ? BADGE_ACTIVE : BADGE_INACTIVE
                  return (
                    <tr key={u.id} className={ui.tr}>
                      <td className={ui.td}>
                        <span className="font-medium text-dark-900">
                          <EntityLink kind="user" id={u.id} tone="name">
                            {u.name}
                          </EntityLink>
                        </span>
                      </td>
                      <td className={ui.td}>{u.email}</td>
                      <td className={ui.tdCenter}>
                        <StatusBadge bg={role.bg} color={role.color}>
                          {ROLE_LABEL[u.role]}
                        </StatusBadge>
                      </td>
                      <td className={ui.tdCenter}>
                        <StatusBadge bg={status.bg} color={status.color}>
                          {status.label}
                        </StatusBadge>
                      </td>
                      <td className={`${ui.tdCenter} whitespace-nowrap`}>
                        {formatDateShort(u.createdAt)}
                      </td>
                      <td className={ui.tdCenter}>
                        <Link
                          to="/users/$id"
                          params={{ id: String(u.id) }}
                          state={trail}
                          className={ui.iconAction}
                          title="Lihat detail"
                          aria-label={`Lihat detail ${u.name}`}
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
            resourceLabel="Pengguna"
            onItemsPerPage={list.setItemsPerPage}
            onPage={list.setCurrentPage}
          />
        </div>
      </div>

      {showFilter && (
        <UserFilter
          onClose={() => setShowFilter(false)}
          initialValues={filters}
          onApply={list.applyFilters}
        />
      )}

      <UserAddModal open={showAdd} onOpenChange={setShowAdd} />
    </>
  )
}
