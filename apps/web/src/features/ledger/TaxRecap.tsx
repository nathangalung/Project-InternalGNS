import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import { useState } from "react"
import EntityLink from "@/components/shared/EntityLink"
import StatCard from "@/components/shared/StatCard"
import StatusBadge from "@/components/shared/StatusBadge"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { TONE } from "@/lib/badge-tone"
import { rangeError, todayInJakarta } from "@/lib/date-range"
import { formatDate, formatRupiah, PENDING_FIGURE, toNum } from "@/lib/format"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import type { TaxDocumentRow, TaxKind } from "@/types/api"
import * as ledgerApi from "./api"
import { TAX_LABEL } from "./bills"
import Field from "./Field"
import { useTaxRecap } from "./hooks"
import { currentMonthRange } from "./list-search"

const BADGE: Record<TaxKind, { bg: string; color: string }> = {
  output: TONE.green,
  input: TONE.blue,
  input_return: TONE.red,
  withheld: TONE.amber,
}

function DocumentLink({ d }: { d: TaxDocumentRow }) {
  if (d.purchaseId) {
    return (
      <EntityLink kind="purchase" id={d.purchaseId}>
        {d.documentNo}
      </EntityLink>
    )
  }
  return (
    <EntityLink kind="invoice" quotationId={d.quotationId}>
      {d.documentNo}
    </EntityLink>
  )
}

// PPN and PPh of a period.
export default function TaxRecap() {
  const navigate = useNavigate()
  const search = useSearch({ from: "/_authed/tax-recap/" })
  const [month] = useState(() => currentMonthRange(todayInJakarta()))
  const from = search.from ?? month.from
  const to = search.to ?? month.to
  const badRange = rangeError(from, to)
  const params = { dateFrom: from, dateTo: to }
  const { data, isLoading } = useTaxRecap(params)
  const documents = data?.documents ?? []
  const net = toNum(data?.netVat)
  const fig = (v: string | number | undefined) => (data ? formatRupiah(v) : PENDING_FIGURE)

  function setPeriod(next: { from?: string; to?: string }) {
    void navigate({
      to: "/tax-recap",
      search: { from, to, ...next },
      replace: true,
      resetScroll: false,
    })
  }

  async function exportXlsx() {
    try {
      await ledgerApi.exportTax(params)
    } catch {
      toast.error("Gagal mengekspor Rekap Pajak.")
    }
  }

  return (
    <div className={ui.pageContent}>
      <div className={ui.pageHeader}>
        <div>
          <h1 className={ui.pageTitle}>Rekap Pajak</h1>
          <p className="m-0 mt-1 text-sm text-dark-600">
            Mengikuti tanggal invoice, faktur vendor, nota retur dan pembayaran klien.
          </p>
        </div>
        <div className={ui.pageActions}>
          <button
            type="button"
            className={`${ui.btnOutline} whitespace-nowrap`}
            onClick={() => void exportXlsx()}
          >
            Ekspor Excel
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <Field id="tax-from" label="Dari Tanggal">
          <input
            id="tax-from"
            type="date"
            className={`${ui.fieldInput} font-sans sm:w-44`}
            value={from}
            onChange={(e) => e.target.value && setPeriod({ from: e.target.value })}
          />
        </Field>
        <Field id="tax-to" label="Sampai Tanggal">
          <input
            id="tax-to"
            type="date"
            className={`${ui.fieldInput} font-sans sm:w-44`}
            value={to}
            onChange={(e) => e.target.value && setPeriod({ to: e.target.value })}
          />
        </Field>
      </div>
      {badRange && (
        <p role="alert" className={ui.fieldError}>
          {badRange}
        </p>
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-4">
        <StatCard label={TAX_LABEL.output} value={fig(data?.outputVat)} tone="green" />
        <StatCard label={TAX_LABEL.input} value={fig(data?.inputVat)} tone="blue" />
        <StatCard
          label={net < 0 ? "PPN Lebih Bayar" : "PPN Harus Disetor"}
          value={fig(Math.abs(net))}
        />
        <StatCard label={TAX_LABEL.withheld} value={fig(data?.withheld)} tone="gold" />
      </div>

      {data &&
        data.missingTaxInvoices + data.missingReturnNotes + data.missingWithholdingSlips > 0 && (
          <div role="note" className="rounded-md bg-accent-100 p-4 text-sm text-accent-800">
            {data.missingTaxInvoices > 0 && (
              <p className="m-0">
                Ada {data.missingTaxInvoices} pembelian dengan PPN yang belum ada faktur pajaknya,
                jadi belum dihitung sebagai PPN masukan. Isi fakturnya di{" "}
                <Link to="/payables" search={{ state: "all" }} className={ui.entityLink}>
                  Hutang
                </Link>
                .
              </p>
            )}
            {data.missingReturnNotes > 0 && (
              <p className="m-0">
                Ada {data.missingReturnNotes} retur ke vendor yang belum ada nota returnya, jadi
                belum mengurangi PPN masukan. Isi nota returnya di{" "}
                <Link to="/payables" search={{ state: "all" }} className={ui.entityLink}>
                  Hutang
                </Link>
                .
              </p>
            )}
            {data.missingWithholdingSlips > 0 && (
              <p className="m-0">
                Ada {data.missingWithholdingSlips} potongan PPh yang belum punya nomor bukti potong.
              </p>
            )}
          </div>
        )}

      <div className={ui.tableWrap}>
        <table className="w-full min-w-[980px] border-collapse">
          <thead>
            <tr className={ui.theadRow}>
              <th className={ui.thTight}>Jenis</th>
              <th className={ui.thTight}>Tanggal</th>
              <th className={ui.thTight}>No. Dokumen</th>
              <th className={ui.thTight}>No. Dokumen Pajak</th>
              <th className={ui.thTight}>Klien atau Vendor</th>
              <th className={ui.thTight}>Nilai Sebelum PPN</th>
              <th className={ui.thTight}>Pajak</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <TableLoadingRow colSpan={7} />}
            {!isLoading && documents.length === 0 && (
              <TableEmptyRow colSpan={7}>Belum ada pajak pada periode ini.</TableEmptyRow>
            )}
            {documents.map((d, i) => (
              <tr key={i} className={ui.tr}>
                <td className={ui.tdTight}>
                  <StatusBadge {...BADGE[d.kind]}>{TAX_LABEL[d.kind]}</StatusBadge>
                </td>
                <td className={`${ui.tdTight} whitespace-nowrap`}>{formatDate(d.date)}</td>
                <td className={`${ui.tdTight} whitespace-nowrap font-semibold`}>
                  <DocumentLink d={d} />
                </td>
                <td className={ui.tdTight}>{d.taxDocumentNo ?? "-"}</td>
                <td className={ui.tdTight}>
                  {d.party}
                  {d.npwp && <span className="block text-[13px] text-dark-500">{d.npwp}</span>}
                </td>
                <td className={ui.tdTightNumber}>{formatRupiah(d.base)}</td>
                <td className={`${ui.tdTightNumber} font-semibold text-dark-900`}>
                  {formatRupiah(d.amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
