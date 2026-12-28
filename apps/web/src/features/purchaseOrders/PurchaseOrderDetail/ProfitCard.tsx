import LoadError from "@/components/shared/LoadError"
import StatusBadge from "@/components/shared/StatusBadge"
import {
  coveredNote,
  estimatedMargin,
  marginText,
  profitBadge,
  profitLabel,
} from "@/features/profit/helpers"
import { usePoProfit } from "@/features/profit/hooks"
import { qe } from "@/features/quotations/wizard-styles"
import { formatRupiah as formatRp } from "@/lib/format"
import { lookupFailure } from "@/lib/lookup"
import { ui } from "@/lib/ui"

// Laba PO, plan beside latest.
export default function ProfitCard({ poId }: { poId: number }) {
  const query = usePoProfit(poId, true)
  const p = query.data
  const failure = lookupFailure(query)
  const rows = p
    ? [
        ["Nilai Penjualan", formatRp(p.salesValue), formatRp(p.salesValue)],
        ["Biaya", formatRp(p.estimatedCost), formatRp(p.cost)],
        ["Laba", formatRp(p.estimatedProfit), formatRp(p.profit)],
        ["Margin", marginText(estimatedMargin(p)), marginText(p.marginPct)],
      ]
    : []

  return (
    <section aria-labelledby="po-profit-title">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 id="po-profit-title" className={qe.sectionTitle}>
          Laba PO
        </h2>
        {p && <StatusBadge {...profitBadge(p.isActual)}>{profitLabel(p.isActual)}</StatusBadge>}
      </div>
      <div className={ui.tableWrap}>
        {failure && <LoadError message="Gagal memuat laba PO." className="p-5" {...failure} />}
        {!failure && !p && <p className="m-0 p-5 text-sm text-[#4A4455]">Memuat laba PO…</p>}
        {p && (
          <>
            <table className="w-full border-collapse">
              <thead>
                <tr className={ui.theadRow}>
                  <th className={ui.thCenter}>Rincian</th>
                  <th className={ui.thCenter}>Estimasi</th>
                  <th className={ui.thCenter}>Terkini</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(([label, est, act]) => (
                  <tr key={label} className={ui.tr}>
                    <th scope="row" className={`${ui.td} text-left font-medium`}>
                      {label}
                    </th>
                    <td className={ui.tdCenter}>{est}</td>
                    <td className={`${ui.tdCenter} font-bold text-[#191C1E]`}>{act}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="m-0 px-5 py-3 text-xs text-dark-600">
              {coveredNote(p.linesCovered, p.linesTotal)}
              {!p.isActual &&
                " Biaya terkini memakai harga beli rencana untuk barang yang belum dibeli."}
              {p.serviceUncounted &&
                " Jasa di PO ini belum punya pembelian, jadi biayanya belum dihitung."}{" "}
              Nilai penjualan tidak termasuk PPN dan ongkir ke klien.
            </p>
          </>
        )}
      </div>
    </section>
  )
}
