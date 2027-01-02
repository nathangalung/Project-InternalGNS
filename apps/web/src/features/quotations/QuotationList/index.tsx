import { useMemo, useState } from "react"
import ActiveFiltersBar, { type FilterChip } from "@/components/shared/ActiveFilters"
import Pagination from "@/components/shared/Pagination"
import { useMe } from "@/features/auth/hooks"
import { toTableRow } from "@/features/quotations/adapters"
import {
  downloadQuotationPdf,
  exportQuotationsXlsx,
  useQuotations,
} from "@/features/quotations/hooks"
import { dateRangeText, totalRangeText } from "@/lib/filter-chips"
import { emptyListText } from "@/lib/list-empty"
import { exportsQuotation, seesCost, seesSelling, writesQuotation } from "@/lib/rbac"
import { ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import { QUOTATION_FILTERS, quotationListSchema } from "../list-search"
import QuotationFilter from "../QuotationFilter"
import { quotationStatusFromLabel } from "../status"
import PageHeader from "./PageHeader"
import QuotationTable from "./QuotationTable"
import { QUOTATION_SORT_API, type QuotationRow } from "./quotationRow"
import SearchBar from "./SearchBar"
import SummaryCards from "./SummaryCards"

type QuotationListProps = {
  onViewDetail?: (id: string) => void
}

// Quotation list orchestrator.
export default function QuotationList({ onViewDetail }: QuotationListProps) {
  const [showFilter, setShowFilter] = useState(false)
  const role = useMe().data?.role
  // Hidden totals dropped from shared URLs.
  const showTotal = seesSelling(role)

  const list = useListScreen(quotationListSchema, "/quotations")
  const { debouncedSearch, filters: activeFilters, itemsPerPage, startIndex, sort } = list
  const { clearSearch, patchFilters } = list
  const hasTotalRange =
    showTotal && (activeFilters.minTotal !== "" || activeFilters.maxTotal !== "")

  const queryParams = useMemo(() => {
    const out: Parameters<typeof useQuotations>[0] = {
      q: debouncedSearch || undefined,
      limit: itemsPerPage,
      offset: startIndex,
    }
    if (sort && (sort.key !== "total" || showTotal)) {
      out.sortBy = QUOTATION_SORT_API[sort.key]
      out.sortDir = sort.dir
    }
    if (activeFilters.statuses.length > 0) {
      out.statuses = activeFilters.statuses.map(quotationStatusFromLabel)
    }
    if (activeFilters.startDate) out.dateFrom = activeFilters.startDate
    if (activeFilters.endDate) out.dateTo = activeFilters.endDate
    if (showTotal) {
      if (activeFilters.minTotal) out.minTotal = activeFilters.minTotal
      if (activeFilters.maxTotal) out.maxTotal = activeFilters.maxTotal
    }
    return out
  }, [debouncedSearch, activeFilters, itemsPerPage, startIndex, sort, showTotal])

  const { data, isLoading } = useQuotations(queryParams)
  const currentData: QuotationRow[] = useMemo(() => (data?.rows ?? []).map(toTableRow), [data])

  const totalItems = data?.total ?? 0
  usePageWithin(list, data?.total)
  const totalPages = list.totalPagesOf(totalItems)

  // Active-filter chips shown above the table.
  const filterChips = useMemo<FilterChip[]>(() => {
    const out: FilterChip[] = []
    if (debouncedSearch) {
      out.push({ key: "q", label: `Cari: "${debouncedSearch}"`, onRemove: clearSearch })
    }
    for (const s of activeFilters.statuses) {
      out.push({
        key: `status-${s}`,
        label: `Status: ${s}`,
        onRemove: () =>
          patchFilters((p) => ({ ...p, statuses: p.statuses.filter((x) => x !== s) })),
      })
    }
    if (activeFilters.startDate || activeFilters.endDate) {
      out.push({
        key: "date",
        label: `Tanggal: ${dateRangeText(activeFilters.startDate, activeFilters.endDate)}`,
        onRemove: () => patchFilters((p) => ({ ...p, startDate: "", endDate: "" })),
      })
    }
    if (hasTotalRange) {
      out.push({
        key: "total",
        label: `Total: ${totalRangeText(activeFilters.minTotal, activeFilters.maxTotal)}`,
        onRemove: () => patchFilters((p) => ({ ...p, minTotal: "", maxTotal: "" })),
      })
    }
    return out
  }, [debouncedSearch, activeFilters, hasTotalRange, clearSearch, patchFilters])

  const clearAllFilters = () => {
    clearSearch()
    list.applyFilters(QUOTATION_FILTERS)
  }

  // Download the quotation PDF.
  const handleDownload = (row: QuotationRow) => {
    void downloadQuotationPdf(Number(row.id), row.displayNo)
  }

  return (
    <>
      <div className={ui.pageContent}>
        <PageHeader
          onExport={exportsQuotation(role) ? () => exportQuotationsXlsx(queryParams) : undefined}
          canCreate={writesQuotation(role)}
        />
        <SummaryCards
          picked={activeFilters.statuses}
          onPick={(statuses) => list.applyFilters({ ...activeFilters, statuses })}
        />
        <SearchBar
          search={list.search}
          onSearch={list.setSearch}
          onOpenFilter={() => setShowFilter(true)}
        />

        <ActiveFiltersBar chips={filterChips} onClearAll={clearAllFilters} />

        <div className={ui.tableWrap}>
          <QuotationTable
            rows={currentData}
            isLoading={isLoading}
            sort={sort}
            onSort={list.setSort}
            onViewDetail={onViewDetail}
            onDownload={exportsQuotation(role) ? handleDownload : undefined}
            showCost={seesCost(role)}
            showTotal={showTotal}
            emptyText={emptyListText(list, "Belum ada Quotation.")}
          />
          <Pagination
            totalItems={totalItems}
            startIndex={startIndex}
            itemsPerPage={itemsPerPage}
            currentPage={list.currentPage}
            totalPages={totalPages}
            resourceLabel="Quotation"
            onItemsPerPage={list.setItemsPerPage}
            onPage={list.setCurrentPage}
          />
        </div>
      </div>

      {showFilter && (
        <QuotationFilter
          onClose={() => setShowFilter(false)}
          initialValues={activeFilters}
          onApply={list.applyFilters}
          showTotalRange={showTotal}
        />
      )}
    </>
  )
}
