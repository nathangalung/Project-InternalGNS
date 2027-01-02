import { useMemo, useState } from "react"
import ActiveFilters from "@/components/shared/ActiveFilters"
import EntityLink from "@/components/shared/EntityLink"
import { BillTabs } from "@/components/shared/PageTabs"
import Pagination from "@/components/shared/Pagination"
import SearchInput from "@/components/shared/SearchInput"
import SortHeader from "@/components/shared/SortHeader"
import StatCard, { type StatTone } from "@/components/shared/StatCard"
import StatusBadge from "@/components/shared/StatusBadge"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { useMe } from "@/features/auth/hooks"
import type { PaginatedList } from "@/lib/api-client"
import { filterChips } from "@/lib/filter-chips"
import { formatDate, formatNumber, formatRupiah, PENDING_FIGURE, toNum } from "@/lib/format"
import { emptyListText } from "@/lib/list-empty"
import { managesInvoices } from "@/lib/rbac"
import { linkAction, ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import type { BillAging, BillState, PayableRow, ReceivableRow } from "@/types/api"
import type { BillSide } from "./api"
import { type Bill, billParams, lateText, STATE_BADGE, STATE_LABEL, STATE_OPTIONS } from "./bills"
import { useAging, usePayables, useReceivables } from "./hooks"
import { BILL_FILTERS, type BillStateFilter, billListSchema } from "./list-search"
import { DeleteOpeningInvoiceModal, OpeningInvoiceModal } from "./OpeningInvoiceModal"
import PaymentModal from "./PaymentModal"
import ReturnNoteModal from "./ReturnNoteModal"
import TaxModal from "./TaxModal"

const LATE_CARDS: [keyof BillAging, string, StatTone][] = [
  ["current", "Belum Jatuh Tempo", "green"],
  ["late1To30", "Terlambat 1-30 Hari", "gold"],
  ["late31To60", "Terlambat 31-60 Hari", "gold"],
  ["lateOver60", "Terlambat 60+ Hari", "red"],
]

const isPayable = (r: ReceivableRow | PayableRow): r is PayableRow => "purchaseId" in r

// Typed by hand, no quotation behind it.
const isOpeningInvoice = (r: ReceivableRow | PayableRow) =>
  !isPayable(r) && r.quotationId === undefined

// The row as something to pay.
function billOf(r: ReceivableRow | PayableRow): Bill {
  return isPayable(r)
    ? {
        side: "payables",
        id: r.purchaseId,
        no: r.purchaseNo,
        party: r.vendorName,
        due: r.due,
        rowVersion: r.rowVersion,
      }
    : {
        side: "receivables",
        id: r.invoiceId,
        no: r.invoiceNo,
        party: r.clientName,
        due: r.due,
        rowVersion: r.rowVersion,
        since: r.invoiceDate,
      }
}

type BillPage = { data?: PaginatedList<ReceivableRow | PayableRow>; isLoading: boolean }

export function Receivables() {
  return <BillList side="receivables" useRows={useReceivables} />
}

export function Payables() {
  return <BillList side="payables" useRows={usePayables} />
}

// Piutang or Hutang, oldest due first.
function BillList({
  side,
  useRows,
}: {
  side: BillSide
  useRows: (params: ReturnType<typeof billParams>) => BillPage
}) {
  const inward = side === "receivables"
  // Finance input opens Piutang only.
  const both = managesInvoices(useMe().data?.role)
  const [paying, setPaying] = useState<Bill | null>(null)
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<Bill | null>(null)
  const [taxing, setTaxing] = useState<PayableRow | null>(null)
  const [returning, setReturning] = useState<PayableRow | null>(null)
  const list = useListScreen(billListSchema, `/${side}`)
  const { debouncedSearch, filters, sort, itemsPerPage, startIndex } = list
  const params = useMemo(
    () => billParams(debouncedSearch, filters, sort, { limit: itemsPerPage, offset: startIndex }),
    [debouncedSearch, filters, sort, itemsPerPage, startIndex],
  )
  const { data, isLoading } = useRows(params)
  const { data: aging } = useAging(side)
  const rows = data?.rows ?? []
  const totalItems = data?.total ?? 0
  usePageWithin(list, data?.total)
  const money = (v: string | number | undefined) => (aging ? formatRupiah(v) : PENDING_FIGURE)

  const chips = filterChips(
    { term: debouncedSearch, clear: list.clearSearch },
    filters,
    BILL_FILTERS,
    {
      state: (v) => (v === "all" ? "Semua Status" : `Status: ${STATE_LABEL[v as BillState]}`),
      late: () => "Terlambat",
    },
    list.patchFilters,
  )
  const sorting = { sort, onSort: list.setSort, tight: true } as const

  return (
    <>
      <div className={ui.pageContent}>
        <div className={ui.pageHeader}>
          <div>
            <h1 className={ui.pageTitle}>{both ? "Piutang & Hutang" : "Piutang"}</h1>
            <p className="m-0 mt-1 text-sm text-dark-600">
              {inward
                ? "Invoice yang masih draf tidak dihitung di sini."
                : "Nota jatuh tempo 30 hari setelah tanggal pembelian."}
            </p>
          </div>
          {inward && (
            <button type="button" className={ui.btnOutline} onClick={() => setAdding(true)}>
              Catat Invoice Lama
            </button>
          )}
        </div>
        <BillTabs active={side} />

        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-4">
          <StatCard label={inward ? "Total Piutang" : "Total Hutang"} value={money(aging?.total)} />
          {LATE_CARDS.map(([key, label, tone]) => (
            <StatCard key={key} label={label} value={money(aging?.[key])} tone={tone} />
          ))}
          {toNum(aging?.overpaid) > 0 && (
            <StatCard
              label={inward ? "Harus Dikembalikan ke Klien" : "Harus Dikembalikan Vendor"}
              value={money(aging?.overpaid)}
              tone="blue"
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 max-sm:flex-col max-sm:items-stretch">
          <SearchInput
            value={list.search}
            onChange={list.setSearch}
            placeholder={
              inward
                ? "Cari nomor invoice atau klien..."
                : "Cari nomor pembelian, nota atau vendor..."
            }
          />
          <select
            aria-label="Status Pembayaran"
            className={`${ui.fieldInput} font-sans sm:w-[200px]`}
            value={filters.state}
            onChange={(e) =>
              list.applyFilters({ ...filters, state: e.target.value as BillStateFilter })
            }
          >
            {STATE_OPTIONS[side].map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-2 text-sm text-dark-900">
            <input
              type="checkbox"
              className={`h-4 w-4 ${ui.focusRing}`}
              checked={filters.late}
              onChange={(e) => list.applyFilters({ ...filters, late: e.target.checked })}
            />
            Hanya yang Terlambat
            {aging?.lateCount ? ` (${formatNumber(aging.lateCount)})` : ""}
          </label>
        </div>

        <ActiveFilters
          chips={chips}
          onClearAll={() => {
            list.clearSearch()
            list.applyFilters(BILL_FILTERS)
          }}
        />

        <div className={ui.tableWrap}>
          <table className="w-full min-w-[1040px] border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <SortHeader
                  label={inward ? "No. Invoice" : "No. Pembelian"}
                  sortKey="no"
                  className="w-[170px]"
                  {...sorting}
                />
                <SortHeader label={inward ? "Klien" : "Vendor"} sortKey="party" {...sorting} />
                <SortHeader label="Tanggal" sortKey="date" first="desc" {...sorting} />
                <SortHeader label="Jatuh Tempo" sortKey="due" {...sorting} />
                <SortHeader label="Total" sortKey="total" first="desc" {...sorting} />
                <SortHeader label="Sisa" sortKey="amount" first="desc" {...sorting} />
                <SortHeader label="Status" sortKey="state" {...sorting} />
                <th className={ui.thTight}>{both ? "Aksi" : "Catat Pembayaran"}</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <TableLoadingRow colSpan={8} />}
              {!isLoading && rows.length === 0 && (
                <TableEmptyRow colSpan={8}>
                  {emptyListText(
                    list,
                    inward ? "Tidak ada piutang." : "Tidak ada hutang ke vendor.",
                  )}
                </TableEmptyRow>
              )}
              {rows.map((r) => {
                const bill = billOf(r)
                return (
                  <tr key={bill.id} className={ui.tr}>
                    <td className={`${ui.tdTight} font-semibold`}>
                      {isPayable(r) ? (
                        <>
                          <EntityLink
                            kind="purchase"
                            id={r.purchaseId}
                            className="whitespace-nowrap"
                          >
                            {r.purchaseNo}
                          </EntityLink>
                          <span className="block text-[13px] font-normal text-dark-500">
                            {r.receiptNo ? `Nota ${r.receiptNo}, ` : ""}
                            {r.statusLabel}
                            {r.hasReceipt ? "" : ", belum ada berkas nota"}
                          </span>
                        </>
                      ) : (
                        <EntityLink
                          kind="invoice"
                          quotationId={r.quotationId}
                          className="whitespace-nowrap"
                        >
                          {r.invoiceNo}
                        </EntityLink>
                      )}
                      {isOpeningInvoice(r) && (
                        <span className="block text-[13px] font-normal text-dark-500">
                          Dicatat manual
                        </span>
                      )}
                    </td>
                    <td className={ui.tdTight}>{bill.party}</td>
                    <td className={`${ui.tdTightCenter} whitespace-nowrap`}>
                      {formatDate(isPayable(r) ? r.purchaseDate : r.invoiceDate)}
                    </td>
                    <td className={`${ui.tdTightCenter} whitespace-nowrap`}>
                      {formatDate(r.dueDate)}
                      {r.daysLate > 0 && (
                        <span className="block text-[13px] font-semibold text-error">
                          {lateText(r.daysLate)}
                        </span>
                      )}
                    </td>
                    <td className={ui.tdTightMoney}>{formatRupiah(r.total)}</td>
                    <td className={`${ui.tdTightMoney} font-semibold text-dark-900`}>
                      {formatRupiah(r.due)}
                    </td>
                    <td className={ui.tdTightCenter}>
                      <StatusBadge {...STATE_BADGE[r.state]}>{STATE_LABEL[r.state]}</StatusBadge>
                    </td>
                    <td className={ui.tdTightCenter}>
                      <div className="flex flex-col items-center gap-1.5 whitespace-nowrap">
                        {(toNum(r.due) > 0 || (toNum(r.due) < 0 && both)) && (
                          <button
                            type="button"
                            className={linkAction}
                            aria-label={`Catat pembayaran ${bill.no}`}
                            onClick={() => setPaying(bill)}
                          >
                            {toNum(r.due) < 0 ? "Uang Kembali" : "Catat Pembayaran"}
                          </button>
                        )}
                        {both && isOpeningInvoice(r) && toNum(r.paid) === 0 && (
                          <button
                            type="button"
                            className={linkAction}
                            aria-label={`Hapus invoice lama ${bill.no}`}
                            onClick={() => setDeleting(bill)}
                          >
                            Hapus
                          </button>
                        )}
                        {isPayable(r) && r.status !== "cancelled" && (
                          <button
                            type="button"
                            className={linkAction}
                            aria-label={`Faktur pajak ${bill.no}`}
                            onClick={() => setTaxing(r)}
                          >
                            {r.taxInvoiceNo ? "Ubah Faktur" : "Isi Faktur"}
                          </button>
                        )}
                        {isPayable(r) && r.hasReturns && r.taxInvoiceNo && (
                          <button
                            type="button"
                            className={linkAction}
                            aria-label={`Nota retur ${bill.no}`}
                            onClick={() => setReturning(r)}
                          >
                            Nota Retur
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
            totalPages={list.totalPagesOf(totalItems)}
            resourceLabel={inward ? "Invoice" : "Pembelian"}
            onItemsPerPage={list.setItemsPerPage}
            onPage={list.setCurrentPage}
          />
        </div>
      </div>

      {paying && <PaymentModal bill={freshBill(paying, rows)} onClose={() => setPaying(null)} />}
      {adding && <OpeningInvoiceModal onClose={() => setAdding(false)} />}
      {deleting && <DeleteOpeningInvoiceModal bill={deleting} onClose={() => setDeleting(null)} />}
      {taxing && (
        <TaxModal
          row={rows.filter(isPayable).find((r) => r.purchaseId === taxing.purchaseId) ?? taxing}
          onClose={() => setTaxing(null)}
        />
      )}
      {returning && (
        <ReturnNoteModal
          row={
            rows.filter(isPayable).find((r) => r.purchaseId === returning.purchaseId) ?? returning
          }
          onClose={() => setReturning(null)}
        />
      )}
    </>
  )
}

// A refusal reloads the version.
function freshBill(bill: Bill, rows: (ReceivableRow | PayableRow)[]): Bill {
  return rows.map(billOf).find((b) => b.id === bill.id) ?? bill
}
