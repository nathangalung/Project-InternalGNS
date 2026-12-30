import { useNavigate, useSearch } from "@tanstack/react-router"
import { useState } from "react"
import { DateInput } from "@/components/shared/DateRangeField"
import EntityLink from "@/components/shared/EntityLink"
import StatCard from "@/components/shared/StatCard"
import StatusBadge from "@/components/shared/StatusBadge"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { rangeError, todayInJakarta } from "@/lib/date-range"
import { formatDate, formatRupiah, PENDING_FIGURE, toNum } from "@/lib/format"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import type { TaxDocumentRow, TaxKind } from "@/types/api"
import * as ledgerApi from "./api"
import { monthRange, TAX_LABEL } from "./helpers"
import { useTaxRecap } from "./hooks"

const BADGE: Record<TaxKind, { bg: string; color: string }> = {
  output: { bg: "#DCFCE7", color: "#166534" },
  input: { bg: "#DBEAFE", color: "#1E40AF" },
  withheld: { bg: "#FEF3C7", color: "#92400E" },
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
  const [month] = useState(() => monthRange(todayInJakarta()))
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
          <p className="m-0 mt-1 text-sm text-dark-500">
            PPN dari invoice, PPN dari faktur vendor, dan PPh yang dipotong klien.
          </p>
        </div>
        <div className={ui.pageActions}>
          <button
            type="button"
            className={`${ui.btnOutline} min-w-[160px] whitespace-nowrap`}
            onClick={() => void exportXlsx()}
          >
            Ekspor Excel
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <DateInput
          label="Dari Tanggal"
          value={from}
          onChange={(v) => v && setPeriod({ from: v })}
        />
        <DateInput label="Sampai Tanggal" value={to} onChange={(v) => v && setPeriod({ to: v })} />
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
          tone="violet"
        />
        <StatCard label={TAX_LABEL.withheld} value={fig(data?.withheld)} tone="gold" />
      </div>

      {data && (data.missingFaktur > 0 || data.missingSlips > 0) && (
        <div role="note" className="rounded-md bg-[#FEF3C7] p-4 text-sm text-[#92400E]">
          {data.missingFaktur > 0 && (
            <p className="m-0">
              {data.missingFaktur} pembelian punya PPN tetapi belum ada faktur pajaknya, jadi belum
              dihitung sebagai PPN masukan. Isi dari halaman Hutang.
            </p>
          )}
          {data.missingSlips > 0 && (
            <p className="m-0">{data.missingSlips} potongan PPh belum punya nomor bukti potong.</p>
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
              <th className={ui.thTight}>No. Faktur atau Bukti Potong</th>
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
                <td className={ui.tdTightCenter}>
                  <StatusBadge {...BADGE[d.kind]}>{TAX_LABEL[d.kind]}</StatusBadge>
                </td>
                <td className={ui.tdTightCenter}>{formatDate(d.date)}</td>
                <td className={`${ui.tdTightCenter} font-bold [overflow-wrap:anywhere]`}>
                  <DocumentLink d={d} />
                </td>
                <td className={ui.tdTightCenter}>{d.taxNo ?? "-"}</td>
                <td className={ui.tdTightCenter}>
                  {d.party}
                  {d.npwp && <span className="block text-[12px] text-dark-500">{d.npwp}</span>}
                </td>
                <td className={ui.tdTightCenter}>{formatRupiah(d.base)}</td>
                <td className={`${ui.tdTightCenter} font-bold text-[#191C1E]`}>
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
