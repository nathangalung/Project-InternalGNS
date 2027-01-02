import { Link } from "@tanstack/react-router"
import { useMemo, useState } from "react"
import ActiveFilters from "@/components/shared/ActiveFilters"
import EntityLink from "@/components/shared/EntityLink"
import FilterButton from "@/components/shared/FilterButton"
import Modal from "@/components/shared/Modal"
import Pagination from "@/components/shared/Pagination"
import SearchInput from "@/components/shared/SearchInput"
import SortHeader from "@/components/shared/SortHeader"
import StatusBadge from "@/components/shared/StatusBadge"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { useMe } from "@/features/auth/hooks"
import Accounts from "@/features/ledger/Accounts"
import { useAccounts } from "@/features/ledger/hooks"
import { ProofLink } from "@/features/ledger/PaymentsCard"
import { TONE } from "@/lib/badge-tone"
import { filterChips } from "@/lib/filter-chips"
import { formatDate, formatRupiah, toNum } from "@/lib/format"
import { emptyListText } from "@/lib/list-empty"
import { managesInvoices } from "@/lib/rbac"
import { toast } from "@/lib/toast"
import { linkAction, ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import type { CashEntryRow } from "@/types/api"
import * as cashApi from "./api"
import CashEntryFilter from "./CashEntryFilter"
import CashEntryModal from "./CashEntryModal"
import { DeletedCashEntries } from "./CashHistory"
import { DIRECTION_LABEL } from "./entryForm"
import { useCashEntries, useCashSummary, useDeleteCashEntry } from "./hooks"
import { CASH_FILTERS, cashListSchema, cashParams } from "./list-search"

const BADGE = {
  in: TONE.green,
  out: TONE.red,
} as const

const isPayment = (r: CashEntryRow) => Boolean(r.invoiceId ?? r.purchaseId)

// What deleting it reopens.
function paymentNote(r: CashEntryRow): string {
  const refund = r.direction === (r.invoiceId ? "out" : "in")
  return refund
    ? `Ini uang kembali untuk ${r.invoiceNo ?? r.purchaseNo}, jadi jumlah yang harus dikembalikan bertambah lagi.`
    : `Ini pembayaran ${r.invoiceNo ?? r.purchaseNo}, jadi sisa tagihannya bertambah lagi.`
}

// The note, its document number linked.
function EntryText({ r }: { r: CashEntryRow }) {
  const no = r.invoiceNo ?? r.purchaseNo
  if (!no) return r.description
  const link = r.invoiceNo ? (
    <EntityLink kind="invoice" quotationId={r.quotationId} className="whitespace-nowrap">
      {no}
    </EntityLink>
  ) : (
    <EntityLink kind="purchase" id={r.purchaseId} className="whitespace-nowrap">
      {no}
    </EntityLink>
  )
  const at = r.description.indexOf(no)
  // A typed note may not name it
  if (at < 0) {
    return (
      <>
        {r.description}, {link}
      </>
    )
  }
  return (
    <>
      {r.description.slice(0, at)}
      {link}
      {r.description.slice(at + no.length)}
    </>
  )
}

// Follows the search and filter.
function FilteredTotal({ label, value }: { label: string; value?: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-dark-600">{label}</dt>
      <dd className="m-0 text-base font-semibold tabular-nums text-dark-900">
        {formatRupiah(value)}
      </dd>
    </div>
  )
}

// Kas & Bank, every movement of money.
export default function CashEntryList() {
  // Only the finance head deletes or exports
  const isHead = managesInvoices(useMe().data?.role)
  const [showFilter, setShowFilter] = useState(false)
  const [editing, setEditing] = useState<CashEntryRow | "new" | null>(null)
  const [deleting, setDeleting] = useState<CashEntryRow | null>(null)
  const [showDeleted, setShowDeleted] = useState(false)
  const remove = useDeleteCashEntry()
  const { data: accounts } = useAccounts()

  const list = useListScreen(cashListSchema, "/cash-entries")
  const { debouncedSearch, filters, itemsPerPage, startIndex, sort } = list
  const sorting = { sort, onSort: list.setSort }
  const filterParams = useMemo(
    () => cashParams(debouncedSearch, filters, null),
    [debouncedSearch, filters],
  )
  const pageParams = useMemo(
    () => cashParams(debouncedSearch, filters, sort, { limit: itemsPerPage, offset: startIndex }),
    [debouncedSearch, filters, sort, itemsPerPage, startIndex],
  )
  const { data, isLoading } = useCashEntries(pageParams)
  const { data: summary } = useCashSummary(filterParams)
  const rows = data?.rows ?? []
  const totalItems = data?.total ?? 0
  usePageWithin(list, data?.total)

  const chips = filterChips(
    { term: debouncedSearch, clear: list.clearSearch },
    filters,
    CASH_FILTERS,
    {
      direction: (v) => `Jenis: ${v === "all" ? "Semua" : DIRECTION_LABEL[v]}`,
      category: (v) => `Kategori: ${v}`,
      accountId: (v) => `Rekening: ${accounts?.find((a) => a.id === v)?.name ?? "..."}`,
      dateFrom: (v) => `Dari: ${formatDate(v)}`,
      dateTo: (v) => `Sampai: ${formatDate(v)}`,
    },
    list.patchFilters,
  )

  async function exportXlsx() {
    try {
      await cashApi.exportXlsx(filterParams)
    } catch {
      toast.error("Gagal mengekspor Kas & Bank.")
    }
  }

  return (
    <>
      <div className={ui.pageContent}>
        <div className={ui.pageHeader}>
          <div>
            <h1 className={ui.pageTitle}>Kas & Bank</h1>
            <p className="m-0 mt-1 text-sm text-dark-600">
              Pembayaran invoice dicatat di{" "}
              <Link to="/receivables" className={ui.entityLink}>
                Piutang
              </Link>
              {isHead && (
                <>
                  , pembayaran nota di{" "}
                  <Link to="/payables" className={ui.entityLink}>
                    Hutang
                  </Link>
                </>
              )}
              .
            </p>
          </div>
          <div className={ui.pageActions}>
            {isHead && (
              <>
                <button
                  type="button"
                  className={`${linkAction} whitespace-nowrap`}
                  onClick={() => setShowDeleted(true)}
                >
                  Catatan Terhapus
                </button>
                <button
                  type="button"
                  className={`${ui.btnOutline} whitespace-nowrap`}
                  onClick={() => void exportXlsx()}
                >
                  Ekspor Excel
                </button>
              </>
            )}
            <button
              type="button"
              className={`${ui.btnPrimary} whitespace-nowrap`}
              onClick={() => setEditing("new")}
            >
              Tambah Catatan
            </button>
          </div>
        </div>

        {isHead && <Accounts />}

        <div className="flex items-center gap-4">
          <SearchInput
            value={list.search}
            onChange={list.setSearch}
            placeholder="Cari keterangan, nomor dokumen, atau nama..."
          />
          <FilterButton onClick={() => setShowFilter(true)} />
        </div>

        <ActiveFilters
          chips={chips}
          onClearAll={() => {
            list.clearSearch()
            list.applyFilters(CASH_FILTERS)
          }}
        />

        <dl className="m-0 flex flex-wrap gap-x-8 gap-y-1 text-sm">
          <FilteredTotal label="Total Masuk" value={summary?.totalIn} />
          <FilteredTotal label="Total Keluar" value={summary?.totalOut} />
        </dl>

        <div className={ui.tableWrap}>
          <table className="w-full min-w-[900px] border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <SortHeader
                  label="Tanggal"
                  sortKey="date"
                  first="desc"
                  className="w-[130px]"
                  {...sorting}
                />
                <SortHeader label="Jenis" sortKey="direction" className="w-[110px]" {...sorting} />
                <SortHeader label="Rekening" sortKey="account" className="w-[150px]" {...sorting} />
                <SortHeader
                  label="Kategori"
                  sortKey="category"
                  className="w-[180px]"
                  {...sorting}
                />
                <th className={`${ui.th} w-[340px]`}>Keterangan</th>
                <SortHeader
                  label="Jumlah"
                  sortKey="amount"
                  first="desc"
                  className="w-[160px]"
                  {...sorting}
                />
                <th className={`${ui.th} w-[140px]`}>{isHead ? "Aksi" : "Ubah"}</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <TableLoadingRow colSpan={7} />}
              {!isLoading && rows.length === 0 && (
                <TableEmptyRow colSpan={7}>
                  {emptyListText(list, "Belum ada catatan kas.")}
                </TableEmptyRow>
              )}
              {!isLoading &&
                rows.map((r) => (
                  <tr key={r.id} className={ui.tr}>
                    <td className={`${ui.tdCenter} whitespace-nowrap`}>
                      {formatDate(r.entryDate)}
                    </td>
                    <td className={ui.tdCenter}>
                      <StatusBadge bg={BADGE[r.direction].bg} color={BADGE[r.direction].color}>
                        {DIRECTION_LABEL[r.direction]}
                      </StatusBadge>
                    </td>
                    <td className={ui.td}>{r.accountName}</td>
                    <td className={ui.td}>{r.category}</td>
                    <td className={`${ui.td} break-words`}>
                      <EntryText r={r} />
                      <span className="block text-[13px] text-dark-600">
                        Oleh {r.createdByName} {r.hasProof && <ProofLink entryId={r.id} />}
                      </span>
                    </td>
                    <td className={`${ui.tdMoney} font-semibold text-dark-900`}>
                      {formatRupiah(r.amount)}
                      {toNum(r.pphAmount) > 0 && (
                        <span className="block text-[13px] font-normal text-dark-500">
                          PPh dipotong {formatRupiah(r.pphAmount)}
                        </span>
                      )}
                    </td>
                    <td className={ui.tdCenter}>
                      <div className="flex items-center justify-center gap-3">
                        {/* A payment is deleted, never edited */}
                        {!isPayment(r) && (
                          <button
                            type="button"
                            className={`rounded-sm text-sm font-semibold text-primary-700 hover:underline ${ui.focusRing}`}
                            aria-label={`Ubah catatan ${r.description}`}
                            onClick={() => setEditing(r)}
                          >
                            Ubah
                          </button>
                        )}
                        {isPayment(r) && !isHead && "-"}
                        {isHead && (
                          <button
                            type="button"
                            className={`rounded-sm text-sm font-semibold text-error hover:underline ${ui.focusRing}`}
                            aria-label={`Hapus catatan ${r.description}`}
                            onClick={() => setDeleting(r)}
                          >
                            Hapus
                          </button>
                        )}
                      </div>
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
            resourceLabel="Catatan"
            onItemsPerPage={list.setItemsPerPage}
            onPage={list.setCurrentPage}
          />
        </div>
      </div>

      {editing && (
        <CashEntryModal
          key={editing === "new" ? "new" : editing.id}
          entry={editing === "new" ? undefined : editing}
          showHistory={isHead}
          onClose={() => setEditing(null)}
        />
      )}

      {showDeleted && <DeletedCashEntries onClose={() => setShowDeleted(false)} />}

      {showFilter && (
        <CashEntryFilter
          initialValues={filters}
          onApply={list.applyFilters}
          onClose={() => setShowFilter(false)}
        />
      )}

      {deleting && (
        <Modal
          title="Hapus Catatan Kas?"
          onClose={() => setDeleting(null)}
          footer={
            <>
              <button type="button" className={ui.modalCancel} onClick={() => setDeleting(null)}>
                Batal
              </button>
              <button
                type="button"
                className={ui.modalSubmit}
                disabled={remove.isPending}
                onClick={() => remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
              >
                {remove.isPending ? "Menghapus..." : "Hapus"}
              </button>
            </>
          }
        >
          <p className="m-0 pb-4 text-sm text-dark-600">
            {DIRECTION_LABEL[deleting.direction]} {formatRupiah(deleting.amount)} pada{" "}
            {formatDate(deleting.entryDate)}, {deleting.description}. Catatan yang dihapus tidak
            dapat dikembalikan, tetapi tetap tampil di Catatan Terhapus.
            {isPayment(deleting) && ` ${paymentNote(deleting)}`}
          </p>
        </Modal>
      )}
    </>
  )
}
