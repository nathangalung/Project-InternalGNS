import { useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useMemo, useState } from "react"
import ActiveFilters, { type FilterChip } from "@/components/shared/ActiveFilters"
import EntityLink from "@/components/shared/EntityLink"
import EyeIcon from "@/components/shared/EyeIcon"
import FilterButton from "@/components/shared/FilterButton"
import Pagination from "@/components/shared/Pagination"
import SearchInput from "@/components/shared/SearchInput"
import SortHeader from "@/components/shared/SortHeader"
import StatCard from "@/components/shared/StatCard"
import StatusBadge from "@/components/shared/StatusBadge"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { useTrailState } from "@/hooks/useNavTrail"
import { downloadPdf, downloadXml } from "@/lib/api-client"
import { dateRangeText, totalRangeText } from "@/lib/filter-chips"
import { formatDate, formatNumber, PENDING_FIGURE } from "@/lib/format"
import { emptyListText } from "@/lib/list-empty"
import { queryKeys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import type { CoretaxRefusal } from "@/types/api"
import * as invoicesApi from "./api"
import CoretaxConfirmModal from "./CoretaxConfirmModal"
import CoretaxRefusalModal from "./CoretaxRefusalModal"
import { runCoretaxDownload, runDownload, safeFileName } from "./download"
import { useInvoiceSummary, useInvoices } from "./hooks"
import InvoiceFilter from "./InvoiceFilter"
import {
  canExportCoretax,
  detailSearch,
  invoiceListParams,
  reexportBulkText,
  reexportInvoiceText,
  rowFromBackend,
} from "./list"
import { INVOICE_FILTERS, invoiceListSchema } from "./list-search"
import type { InvoiceRow } from "./types"
import { INVOICE_LABEL, INVOICE_STATUS_STYLE } from "./types"

const STATUS_CARDS = [
  { status: "DRAFT", tone: "gold" },
  { status: "SENT", tone: "blue" },
  { status: "PAID", tone: "green" },
  { status: "OVERDUE", tone: "red" },
] as const

type InvoiceListProps = {
  // Cancelled rows name themselves
  onViewDetail?: (quotationId: number, search: { invoiceId?: number }) => void
}

export default function InvoiceList({ onViewDetail }: InvoiceListProps) {
  const trail = useTrailState()
  const [showFilter, setShowFilter] = useState(false)
  const [refused, setRefused] = useState<CoretaxRefusal[] | null>(null)
  const [confirm, setConfirm] = useState<{ message: string; run: () => void } | null>(null)
  const qc = useQueryClient()

  const list = useListScreen(invoiceListSchema, "/invoices")
  const { debouncedSearch, filters: activeFilters, itemsPerPage, startIndex, sort } = list
  const sorting = { sort, onSort: list.setSort }
  const { clearSearch, patchFilters } = list

  const queryParams = useMemo(
    () => invoiceListParams(debouncedSearch, activeFilters, itemsPerPage, startIndex, sort),
    [debouncedSearch, activeFilters, itemsPerPage, startIndex, sort],
  )

  const { data: rawList, isLoading } = useInvoices(queryParams)
  const { data: summaryData } = useInvoiceSummary()

  const currentRows: InvoiceRow[] = useMemo(() => {
    return (rawList?.rows ?? []).map(rowFromBackend)
  }, [rawList])

  const totalItems = rawList?.total ?? 0
  usePageWithin(list, rawList?.total)
  const totalPages = list.totalPagesOf(totalItems)

  const counts = {
    total: summaryData?.total,
    DRAFT: summaryData?.draft,
    SENT: summaryData?.sent,
    PAID: summaryData?.paid,
    OVERDUE: summaryData?.overdue,
    awaiting: summaryData?.awaitingReplacement,
  }

  // A card changes only the status.
  const only =
    !activeFilters.awaiting && activeFilters.statuses.length === 1
      ? activeFilters.statuses[0]
      : null
  const pickStatus = (status: InvoiceRow["status"] | null) =>
    list.applyFilters({ ...activeFilters, awaiting: false, statuses: status ? [status] : [] })

  // Active-filter chips shown above the table.
  const filterChips = useMemo<FilterChip[]>(() => {
    const out: FilterChip[] = []
    if (debouncedSearch) {
      out.push({ key: "q", label: `Cari: "${debouncedSearch}"`, onRemove: clearSearch })
    }
    for (const s of activeFilters.statuses) {
      out.push({
        key: `status-${s}`,
        label: `Status: ${INVOICE_LABEL[s]}`,
        onRemove: () =>
          patchFilters((p) => ({ ...p, statuses: p.statuses.filter((x) => x !== s) })),
      })
    }
    if (activeFilters.createdStart || activeFilters.createdEnd) {
      out.push({
        key: "created",
        label: `Tanggal invoice: ${dateRangeText(activeFilters.createdStart, activeFilters.createdEnd)}`,
        onRemove: () => patchFilters((p) => ({ ...p, createdStart: "", createdEnd: "" })),
      })
    }
    if (activeFilters.dueStart || activeFilters.dueEnd) {
      out.push({
        key: "due",
        label: `Jatuh tempo: ${dateRangeText(activeFilters.dueStart, activeFilters.dueEnd)}`,
        onRemove: () => patchFilters((p) => ({ ...p, dueStart: "", dueEnd: "" })),
      })
    }
    if (activeFilters.awaiting) {
      out.push({
        key: "awaiting",
        label: "Menunggu Pengganti",
        onRemove: () => patchFilters((p) => ({ ...p, awaiting: false })),
      })
    }
    if (activeFilters.minTotal !== "" || activeFilters.maxTotal !== "") {
      out.push({
        key: "total",
        label: `Total: ${totalRangeText(activeFilters.minTotal, activeFilters.maxTotal)}`,
        onRemove: () => patchFilters((p) => ({ ...p, minTotal: "", maxTotal: "" })),
      })
    }
    return out
  }, [debouncedSearch, activeFilters, clearSearch, patchFilters])

  // Stamps change, reload the rows.
  async function coretaxDownload(run: () => Promise<void>, fallback: string) {
    await runCoretaxDownload(run, fallback, setRefused)
    await qc.invalidateQueries({ queryKey: queryKeys.invoices.all })
  }

  function exportRowXml(row: InvoiceRow) {
    const run = () =>
      coretaxDownload(
        () =>
          downloadXml(
            `/invoices/${row.id}/coretax.xml`,
            `${safeFileName(row.invoiceNo)}.coretax.xml`,
          ),
        "Gagal mengunduh XML Coretax.",
      )
    if (row.coretaxExportedAt) {
      setConfirm({ message: reexportInvoiceText(row.invoiceNo, row.coretaxExportedAt), run })
    } else void run()
  }

  async function exportBulk() {
    const run = () =>
      coretaxDownload(() => invoicesApi.exportCoretaxXlsx(queryParams), "Gagal mengekspor Coretax.")
    let exported: number
    try {
      exported = await invoicesApi.countCoretaxExported(queryParams)
    } catch {
      toast.error("Gagal memeriksa riwayat ekspor Coretax. Coba lagi.")
      return
    }
    if (exported > 0) setConfirm({ message: reexportBulkText(exported), run })
    else void run()
  }

  const clearAllFilters = () => {
    clearSearch()
    list.applyFilters(INVOICE_FILTERS)
  }

  return (
    <>
      <div className={ui.pageContent}>
        <div className={ui.pageHeader}>
          <h1 className={ui.pageTitle}>Catatan Penjualan</h1>
          <div className={ui.pageActionsTight}>
            <button
              type="button"
              className={`${ui.btnOutline} whitespace-nowrap`}
              onClick={() =>
                runDownload(() => invoicesApi.exportXlsx(queryParams), "Gagal mengekspor Excel.")
              }
            >
              <svg
                aria-hidden="true"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              Ekspor Excel
            </button>
            <button
              type="button"
              className={`${ui.btnOutline} whitespace-nowrap`}
              onClick={() => void exportBulk()}
            >
              <svg
                aria-hidden="true"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              Ekspor Coretax
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          <StatCard
            label="Total Invoice"
            value={formatNumber(counts.total, PENDING_FIGURE)}
            onClick={() => pickStatus(null)}
          />
          {STATUS_CARDS.map(({ status, tone }) => (
            <StatCard
              key={status}
              tone={tone}
              label={INVOICE_LABEL[status]}
              value={formatNumber(counts[status], PENDING_FIGURE)}
              onClick={() => pickStatus(only === status ? null : status)}
              active={only === status}
            />
          ))}
          <StatCard
            label="Menunggu Pengganti"
            value={formatNumber(counts.awaiting, PENDING_FIGURE)}
            onClick={() =>
              list.applyFilters({ ...INVOICE_FILTERS, awaiting: !activeFilters.awaiting })
            }
            active={activeFilters.awaiting}
          />
        </div>

        <div className="flex items-center gap-4 pt-2">
          <SearchInput
            value={list.search}
            onChange={list.setSearch}
            placeholder="Cari nomor invoice atau klien..."
          />
          <FilterButton onClick={() => setShowFilter(true)} />
        </div>

        <ActiveFilters chips={filterChips} onClearAll={clearAllFilters} />

        <div className={ui.tableWrap}>
          <table className="w-full border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <SortHeader
                  label="Nomor Invoice"
                  sortKey="invoiceNo"
                  first="desc"
                  className="w-[150px]"
                  {...sorting}
                />
                <SortHeader
                  label="Nama Klien"
                  sortKey="client"
                  className="w-[200px]"
                  {...sorting}
                />
                <SortHeader
                  label="Tanggal Invoice"
                  sortKey="invoiceDate"
                  first="desc"
                  className="w-[160px]"
                  {...sorting}
                />
                <SortHeader
                  label="Jatuh Tempo"
                  sortKey="dueDate"
                  className="w-[140px]"
                  {...sorting}
                />
                <SortHeader
                  label="Total Tagihan"
                  sortKey="total"
                  first="desc"
                  className="w-[160px]"
                  {...sorting}
                />
                <SortHeader label="Status" sortKey="status" className="w-[130px]" {...sorting} />
                <th className={`${ui.th} w-[100px]`}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <TableLoadingRow colSpan={7} />}
              {!isLoading && currentRows.length === 0 && (
                <TableEmptyRow colSpan={7}>
                  {emptyListText(
                    list,
                    "Belum ada Invoice. Invoice dibuat otomatis ketika status PO menjadi Dikirim.",
                  )}
                </TableEmptyRow>
              )}
              {!isLoading &&
                currentRows.map((row) => {
                  const style = INVOICE_STATUS_STYLE[row.status]
                  // Old bills have no page.
                  const { quotationId } = row
                  return (
                    <tr key={row.id} className={ui.tr}>
                      <td className={`${ui.td} whitespace-nowrap font-semibold`}>
                        {row.status === "CANCELLED" ? (
                          <Link
                            to="/invoices/$id"
                            params={{ id: String(row.quotationId) }}
                            search={detailSearch(row)}
                            state={trail}
                            className={ui.entityLink}
                          >
                            {row.invoiceNo}
                          </Link>
                        ) : (
                          <EntityLink kind="invoice" quotationId={row.quotationId}>
                            {row.invoiceNo}
                          </EntityLink>
                        )}
                      </td>
                      <td className={`${ui.td} min-w-44 font-medium text-dark-900`}>
                        <EntityLink kind="client" id={row.companyClientId} tone="name">
                          {row.client}
                        </EntityLink>
                      </td>
                      <td className={`${ui.tdCenter} whitespace-nowrap`}>
                        {formatDate(row.createdAt)}
                      </td>
                      <td className={`${ui.tdCenter} whitespace-nowrap`}>
                        {formatDate(row.dueDate) || "-"}
                      </td>
                      <td className={`${ui.tdMoney} font-semibold text-dark-900`}>{row.total}</td>
                      <td className={ui.tdCenter}>
                        <StatusBadge bg={style.bg} color={style.color}>
                          {INVOICE_LABEL[row.status]}
                        </StatusBadge>
                      </td>
                      <td className={`${ui.tdCenter} px-2`}>
                        <div className="flex items-center justify-center gap-0.5">
                          {quotationId === undefined && (
                            <span className="text-[13px] text-dark-600">Dicatat manual</span>
                          )}
                          {quotationId !== undefined && (
                            <>
                              <button
                                type="button"
                                title="Lihat detail"
                                aria-label={`Lihat detail ${row.invoiceNo}`}
                                className={ui.iconAction}
                                onClick={() => onViewDetail?.(quotationId, detailSearch(row))}
                              >
                                <EyeIcon size={18} />
                              </button>
                              <button
                                type="button"
                                title="Unduh invoice"
                                aria-label={`Unduh invoice ${row.invoiceNo}`}
                                className={ui.iconAction}
                                onClick={() =>
                                  runDownload(
                                    () =>
                                      downloadPdf(
                                        `/invoices/${row.id}/pdf`,
                                        `${safeFileName(row.invoiceNo)}.pdf`,
                                      ),
                                    "Gagal mengunduh PDF invoice.",
                                  )
                                }
                              >
                                <svg
                                  aria-hidden="true"
                                  width="18"
                                  height="18"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                  <polyline points="7 10 12 15 17 10" />
                                  <line x1="12" y1="15" x2="12" y2="3" />
                                </svg>
                              </button>
                            </>
                          )}
                          {canExportCoretax(row) && (
                            <button
                              type="button"
                              title="Unduh Coretax XML"
                              aria-label={`Unduh Coretax XML ${row.invoiceNo}`}
                              className={ui.iconAction}
                              onClick={() => exportRowXml(row)}
                            >
                              <svg
                                aria-hidden="true"
                                width="18"
                                height="18"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                                <polyline points="14 2 14 8 20 8" />
                                <path d="m9 13 2 2 4-4" />
                              </svg>
                            </button>
                          )}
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
            resourceLabel="Invoice"
            onItemsPerPage={list.setItemsPerPage}
            onPage={list.setCurrentPage}
            isLoading={isLoading}
          />
        </div>
      </div>

      {showFilter && (
        <InvoiceFilter
          onClose={() => setShowFilter(false)}
          initialValues={activeFilters}
          onApply={list.applyFilters}
        />
      )}
      {refused && <CoretaxRefusalModal refused={refused} onClose={() => setRefused(null)} />}
      {confirm && (
        <CoretaxConfirmModal
          message={confirm.message}
          onConfirm={confirm.run}
          onClose={() => setConfirm(null)}
        />
      )}
    </>
  )
}
