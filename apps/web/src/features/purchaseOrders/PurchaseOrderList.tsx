import { useMemo, useState } from "react"
import ActiveFilters, { type FilterChip } from "@/components/shared/ActiveFilters"
import EntityLink from "@/components/shared/EntityLink"
import EyeIcon from "@/components/shared/EyeIcon"
import FilterButton from "@/components/shared/FilterButton"
import Pagination from "@/components/shared/Pagination"
import SearchInput from "@/components/shared/SearchInput"
import SortHeader from "@/components/shared/SortHeader"
import StatusBadge from "@/components/shared/StatusBadge"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { useMe } from "@/features/auth/hooks"
import { dateRangeText, totalRangeText } from "@/lib/filter-chips"
import { formatDate } from "@/lib/format"
import { emptyListText } from "@/lib/list-empty"
import { managesPOs, seesSelling } from "@/lib/rbac"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import { poRowFromBackend } from "./adapters"
import * as purchaseOrdersApi from "./api"
import { type PoDetails, useDeliveryNoteDownload, usePoUpload, usePurchaseOrders } from "./hooks"
import { PO_FILTERS, poListSchema } from "./list-search"
import PoNumber from "./PoNumber"
import { canDownloadDeliveryNote } from "./PurchaseOrderDetail/deliveryNote"
import { isPoFileLocked, poRef } from "./PurchaseOrderDetail/poEditRules"
import { PO_LABEL, PO_STATUS_BADGE } from "./PurchaseOrderDetail/poStatus"
import PurchaseOrderFilter from "./PurchaseOrderFilter"
import type { PoRow } from "./types"
import UploadPoModal from "./UploadPoModal"

type PurchaseOrderListProps = {
  onViewDetail?: (quotationId: number) => void
}

export default function PurchaseOrderList({ onViewDetail }: PurchaseOrderListProps) {
  const role = useMe().data?.role
  // Totals are harga jual, uploads head-only
  const showTotal = seesSelling(role)
  const writes = managesPOs(role)
  // By PO id, so refetch refreshes it.
  const [uploadPoId, setUploadPoId] = useState<number | null>(null)
  const [showFilter, setShowFilter] = useState(false)

  const list = useListScreen(poListSchema, "/purchase-orders")
  const { debouncedSearch, filters: activeFilters, itemsPerPage, startIndex } = list
  // A hidden total sorts by date
  const sort = list.sort?.key === "total" && !showTotal ? poListSchema.sort : list.sort
  const sorting = { sort: sort ?? null, onSort: list.setSort }
  const { clearSearch, patchFilters } = list
  // Drop total filters the role cannot see.
  const hasTotalRange =
    showTotal && (activeFilters.minTotal !== "" || activeFilters.maxTotal !== "")

  const queryParams = useMemo(() => {
    const out: Parameters<typeof usePurchaseOrders>[0] = {
      q: debouncedSearch || undefined,
      limit: itemsPerPage,
      offset: startIndex,
      sortBy: sort?.key,
      sortDir: sort?.dir,
    }
    if (activeFilters.statuses.length > 0) {
      out.status = activeFilters.statuses.join(",")
    }
    if (activeFilters.startDate) out.dateFrom = activeFilters.startDate
    if (activeFilters.endDate) out.dateTo = activeFilters.endDate
    if (showTotal) {
      if (activeFilters.minTotal) out.minTotal = activeFilters.minTotal
      if (activeFilters.maxTotal) out.maxTotal = activeFilters.maxTotal
    }
    return out
  }, [debouncedSearch, activeFilters, itemsPerPage, startIndex, sort, showTotal])

  const { data: rawList, isLoading } = usePurchaseOrders(queryParams)

  const currentRows: PoRow[] = useMemo(() => (rawList?.rows ?? []).map(poRowFromBackend), [rawList])
  const uploadRow = currentRows.find((r) => r.id === uploadPoId)
  const upload = usePoUpload(uploadRow)
  const downloadNote = useDeliveryNoteDownload()

  const totalItems = rawList?.total ?? 0
  usePageWithin(list, rawList?.total)
  const totalPages = list.totalPagesOf(totalItems)

  async function handleUploadSubmit(file: File | null, details: PoDetails) {
    const result = await upload.save(file, details)
    if (result.saved) setUploadPoId(null)
    return result.errors
  }

  // The first download issues the number.
  async function handleDownloadDN(row: PoRow) {
    try {
      await downloadNote(row)
    } catch {
      toast.error("Gagal mengunduh Surat Jalan.")
    }
  }

  async function handleExport() {
    try {
      await purchaseOrdersApi.exportXlsx(queryParams)
    } catch {
      toast.error("Gagal mengekspor data Purchase Order.")
    }
  }

  // Active-filter chips shown above the table.
  const filterChips = useMemo<FilterChip[]>(() => {
    const out: FilterChip[] = []
    if (debouncedSearch) {
      out.push({ key: "q", label: `Cari: "${debouncedSearch}"`, onRemove: clearSearch })
    }
    for (const s of activeFilters.statuses) {
      out.push({
        key: `status-${s}`,
        label: `Status: ${PO_LABEL[s]}`,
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
    list.applyFilters(PO_FILTERS)
  }

  return (
    <>
      <div className={ui.pageContent}>
        <div className={ui.pageHeader}>
          <h1 className={ui.pageTitle}>Daftar Purchase Order</h1>
          <div className={ui.pageActionsTight}>
            {showTotal && (
              <button
                type="button"
                className={`${ui.btnOutline} whitespace-nowrap`}
                onClick={() => void handleExport()}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                Ekspor Excel
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-4 pt-2">
          <SearchInput
            value={list.search}
            onChange={list.setSearch}
            placeholder="Cari nomor PO atau klien..."
          />
          <FilterButton onClick={() => setShowFilter(true)} />
        </div>

        <ActiveFilters chips={filterChips} onClearAll={clearAllFilters} />

        <div className={ui.tableWrap}>
          <table className="w-full border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <SortHeader
                  label="Nomor PO"
                  sortKey="poNumber"
                  className="w-[130px]"
                  {...sorting}
                />
                <SortHeader
                  label="Nomor Quotation"
                  sortKey="quotationNo"
                  first="desc"
                  className="w-[140px]"
                  {...sorting}
                />
                <SortHeader
                  label="Nama Klien"
                  sortKey="client"
                  className="w-[200px]"
                  {...sorting}
                />
                <SortHeader
                  label="Tanggal PO"
                  sortKey="poDate"
                  first="desc"
                  className="w-[160px]"
                  {...sorting}
                />
                {showTotal && (
                  <SortHeader
                    label="Total PO"
                    sortKey="total"
                    first="desc"
                    className="w-[150px]"
                    {...sorting}
                  />
                )}
                <SortHeader label="Status" sortKey="status" className="w-[150px]" {...sorting} />
                <th className={`${ui.th} w-[110px]`}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <TableLoadingRow colSpan={showTotal ? 7 : 6} />}
              {!isLoading && currentRows.length === 0 && (
                <TableEmptyRow colSpan={showTotal ? 7 : 6}>
                  {emptyListText(
                    list,
                    "Belum ada Purchase Order. PO terbuat otomatis ketika quotation disetujui.",
                  )}
                </TableEmptyRow>
              )}
              {!isLoading &&
                currentRows.map((row) => {
                  const status = PO_STATUS_BADGE[row.status]
                  const dnReady = canDownloadDeliveryNote(row)
                  // A delivered PO keeps its file
                  const uploadLabel = isPoFileLocked(row.status)
                    ? "Ubah detail PO"
                    : "Unggah berkas PO"
                  return (
                    <tr key={row.quotationId} className={ui.tr}>
                      <td className={`${ui.td} font-semibold`}>
                        <EntityLink
                          kind="purchaseOrder"
                          quotationId={row.quotationId}
                          className="inline-block max-w-56 [overflow-wrap:anywhere]"
                        >
                          {row.poNumber ?? <PoNumber />}
                        </EntityLink>
                      </td>
                      <td className={`${ui.td} whitespace-nowrap`}>
                        <EntityLink kind="quotation" id={row.quotationId}>
                          {row.quotationNo}
                        </EntityLink>
                      </td>
                      <td className={`${ui.td} min-w-44 font-medium text-dark-900`}>
                        <EntityLink kind="client" id={row.companyClientId} tone="name">
                          {row.client}
                        </EntityLink>
                      </td>
                      <td className={`${ui.tdCenter} whitespace-nowrap`}>{formatDate(row.date)}</td>
                      {showTotal && (
                        <td className={`${ui.tdMoney} font-semibold text-dark-900`}>{row.total}</td>
                      )}
                      <td className={ui.tdCenter}>
                        <StatusBadge bg={status.bg} color={status.color}>
                          {PO_LABEL[row.status]}
                        </StatusBadge>
                      </td>
                      <td className={`${ui.tdCenter} px-2`}>
                        <div className="flex items-center justify-center gap-0.5">
                          <button
                            type="button"
                            title="Lihat detail"
                            aria-label={`Lihat detail ${poRef(row)}`}
                            className={ui.iconAction}
                            onClick={() => onViewDetail?.(row.quotationId)}
                          >
                            <EyeIcon size={18} />
                          </button>
                          {writes && (
                            <button
                              type="button"
                              title={uploadLabel}
                              aria-label={`${uploadLabel} ${poRef(row)}`}
                              className={ui.iconAction}
                              onClick={() => setUploadPoId(row.id)}
                            >
                              <svg
                                width="18"
                                height="18"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                <polyline points="17 8 12 3 7 8" />
                                <line x1="12" y1="3" x2="12" y2="15" />
                              </svg>
                            </button>
                          )}
                          <button
                            type="button"
                            title={
                              dnReady
                                ? "Unduh Surat Jalan"
                                : "Surat Jalan tersedia setelah status Dalam Progres"
                            }
                            aria-label={`Unduh Surat Jalan ${poRef(row)}`}
                            disabled={!dnReady}
                            className={
                              dnReady
                                ? ui.iconAction
                                : "inline-flex cursor-default items-center rounded-sm p-1 text-dark-300"
                            }
                            onClick={() => dnReady && void handleDownloadDN(row)}
                          >
                            <svg
                              width="18"
                              height="18"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                              <polyline points="7 10 12 15 17 10" />
                              <line x1="12" y1="15" x2="12" y2="3" />
                            </svg>
                          </button>
                        </div>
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
            resourceLabel="Purchase Order"
            onItemsPerPage={list.setItemsPerPage}
            onPage={list.setCurrentPage}
            isLoading={isLoading}
          />
        </div>
      </div>

      {uploadRow && (
        <UploadPoModal
          row={uploadRow}
          hasExistingFile={Boolean(uploadRow.objectKey && uploadRow.fileName)}
          submitting={upload.isPending}
          detailsLocked={upload.detailsLocked}
          checking={upload.checking}
          onClose={() => setUploadPoId(null)}
          onSubmit={handleUploadSubmit}
        />
      )}

      {showFilter && (
        <PurchaseOrderFilter
          onClose={() => setShowFilter(false)}
          initialValues={activeFilters}
          onApply={list.applyFilters}
          showTotalRange={showTotal}
        />
      )}
    </>
  )
}
