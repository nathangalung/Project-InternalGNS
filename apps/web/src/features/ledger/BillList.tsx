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
import { chip, linkAction, ui } from "@/lib/ui"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import type { BillAging, PayableRow, ReceivableRow } from "@/types/api"
import type { BillSide } from "./api"
import { type Bill, billParams, lateText, STATE_BADGE, STATE_CHIPS, STATE_LABEL } from "./helpers"
import { useAging, usePayables, useReceivables } from "./hooks"
import { BILL_FILTERS, billListSchema } from "./list-search"
import { DeleteOpeningModal, OpeningModal } from "./OpeningModal"
import PaymentModal from "./PaymentModal"
import TaxModal from "./TaxModal"

const LATE_CARDS: [keyof BillAging, string, StatTone][] = [
  ["current", "Belum Jatuh Tempo", "green"],
  ["late30", "Terlambat 1 sampai 30 Hari", "gold"],
  ["late60", "Terlambat 31 sampai 60 Hari", "gold"],
  ["lateMore", "Terlambat Lebih dari 60 Hari", "red"],
]

const isPayable = (r: ReceivableRow | PayableRow): r is PayableRow => "purchaseId" in r

// Typed by hand, no quotation behind it.
const isOpening = (r: ReceivableRow | PayableRow) => !isPayable(r) && r.quotationId === undefined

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
      state: (v) => `Status: ${STATE_CHIPS[side].find((s) => s.value === v)?.label ?? v}`,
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
            <p className="m-0 mt-1 text-sm text-dark-500">
              {inward
                ? "Invoice yang sudah dikirim dan belum lunas, juga uang klien yang harus dikembalikan."
                : "Pembelian yang harus dibayar ke vendor, jatuh tempo 30 hari setelah tanggal pembelian."}
            </p>
          </div>
          {inward && (
            <button type="button" className={ui.btnPrimary} onClick={() => setAdding(true)}>
              Catat Invoice Lama
            </button>
          )}
        </div>
        <BillTabs active={side} />

        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-4">
          <StatCard
            label={inward ? "Total Piutang" : "Total Hutang"}
            value={money(aging?.total)}
            tone="violet"
          />
          {LATE_CARDS.map(([key, label, tone]) => (
            <StatCard key={key} label={label} value={money(aging?.[key])} tone={tone} />
          ))}
          {toNum(aging?.overpaid) > 0 && (
            <StatCard
              label={inward ? "Harus Dikembalikan ke Klien" : "Harus Dikembalikan Vendor"}
              value={money(aging?.overpaid)}
              tone="blue"
              active={filters.state === "over"}
              onClick={() => list.applyFilters({ state: "over", late: false })}
            />
          )}
        </div>

        <div className="flex flex-col gap-4">
          <SearchInput
            value={list.search}
            onChange={list.setSearch}
            placeholder={
              inward
                ? "Cari nomor invoice atau klien..."
                : "Cari nomor pembelian, nota atau vendor..."
            }
          />
          <fieldset
            aria-label="Status Pembayaran"
            className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0"
          >
            {STATE_CHIPS[side].map((s) => (
              <button
                key={s.value}
                type="button"
                aria-pressed={filters.state === s.value}
                className={chip(filters.state === s.value)}
                onClick={() => list.applyFilters({ ...filters, state: s.value })}
              >
                {s.label}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={filters.late}
              className={chip(filters.late)}
              onClick={() => list.applyFilters({ ...filters, late: !filters.late })}
            >
              Terlambat{aging?.lateCount ? ` (${formatNumber(aging.lateCount)})` : ""}
            </button>
          </fieldset>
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
                <th className={ui.thTight}>{inward ? "Klien" : "Vendor"}</th>
                <th className={ui.thTight}>Tanggal</th>
                <SortHeader label="Jatuh Tempo" sortKey="due" {...sorting} />
                <th className={ui.thTight}>Total</th>
                <th className={ui.thTight}>Sudah Dibayar</th>
                <SortHeader label="Sisa" sortKey="amount" first="desc" {...sorting} />
                <th className={ui.thTight}>Status</th>
                <th className={ui.thTight}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <TableLoadingRow colSpan={9} />}
              {!isLoading && rows.length === 0 && (
                <TableEmptyRow colSpan={9}>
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
                    <td className={`${ui.tdTightCenter} font-bold [overflow-wrap:anywhere]`}>
                      {isPayable(r) ? (
                        <>
                          <EntityLink kind="purchase" id={r.purchaseId}>
                            {r.purchaseNo}
                          </EntityLink>
                          <span className="block text-[12px] font-normal text-dark-500">
                            {r.receiptNo ? `Nota ${r.receiptNo}` : r.statusLabel}
                            {r.hasReceipt ? "" : ", belum ada berkas nota"}
                          </span>
                        </>
                      ) : (
                        <EntityLink kind="invoice" quotationId={r.quotationId}>
                          {r.invoiceNo}
                        </EntityLink>
                      )}
                      {isOpening(r) && (
                        <span className="block text-[12px] font-normal text-dark-500">
                          Dicatat manual
                        </span>
                      )}
                    </td>
                    <td className={ui.tdTightCenter}>{bill.party}</td>
                    <td className={ui.tdTightCenter}>
                      {formatDate(isPayable(r) ? r.purchaseDate : r.invoiceDate)}
                    </td>
                    <td className={ui.tdTightCenter}>
                      {formatDate(r.dueDate)}
                      {r.daysLate > 0 && (
                        <span className="block text-[12px] font-semibold text-error">
                          {lateText(r.daysLate)}
                        </span>
                      )}
                    </td>
                    <td className={ui.tdTightCenter}>{formatRupiah(r.total)}</td>
                    <td className={ui.tdTightCenter}>{formatRupiah(r.paid)}</td>
                    <td className={`${ui.tdTightCenter} font-bold text-[#191C1E]`}>
                      {formatRupiah(r.due)}
                    </td>
                    <td className={ui.tdTightCenter}>
                      <StatusBadge {...STATE_BADGE[r.state]}>{STATE_LABEL[r.state]}</StatusBadge>
                    </td>
                    <td className={ui.tdTightCenter}>
                      <div className="flex flex-col items-center gap-1.5">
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
                        {both && isOpening(r) && toNum(r.paid) === 0 && (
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
                            {r.fakturNo ? "Ubah Faktur" : "Isi Faktur"}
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
      {adding && <OpeningModal onClose={() => setAdding(false)} />}
      {deleting && <DeleteOpeningModal bill={deleting} onClose={() => setDeleting(null)} />}
      {taxing && (
        <TaxModal
          row={rows.filter(isPayable).find((r) => r.purchaseId === taxing.purchaseId) ?? taxing}
          onClose={() => setTaxing(null)}
        />
      )}
    </>
  )
}

// A refusal reloads the version.
function freshBill(bill: Bill, rows: (ReceivableRow | PayableRow)[]): Bill {
  return rows.map(billOf).find((b) => b.id === bill.id) ?? bill
}
