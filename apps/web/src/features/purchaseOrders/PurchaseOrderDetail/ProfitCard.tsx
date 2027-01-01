import LoadError from "@/components/shared/LoadError"
import { usePoProfit } from "@/features/profit/hooks"
import { coveredNote, estimatedMargin, marginText } from "@/features/profit/profitFigures"
import { formatRupiah as formatRp, toNum } from "@/lib/format"
import { lookupFailure } from "@/lib/lookup"
import { ui } from "@/lib/ui"

// Planned profit beside the latest.
export default function ProfitCard({ poId }: { poId: number }) {
  const query = usePoProfit(poId, true)
  const p = query.data
  const title = (
    <h2 id="po-profit-title" className={`${ui.sectionTitle} mb-3`}>
      Laba PO
    </h2>
  )
  if (!p) {
    const failure = lookupFailure(query)
    return (
      <section aria-labelledby="po-profit-title">
        {title}
        <div className={ui.panel}>
          {failure ? (
            <LoadError message="Gagal memuat laba PO." {...failure} />
          ) : (
            <p className="m-0 text-sm text-dark-600">Memuat laba PO...</p>
          )}
        </div>
      </section>
    )
  }

  // Nothing bought repeats the plan.
  const latest = p.isActual || toNum(p.cost) !== toNum(p.estimatedCost)
  const rows = [
    ["Nilai Penjualan", formatRp(p.salesValue), formatRp(p.salesValue)],
    ["Biaya", formatRp(p.estimatedCost), formatRp(p.cost)],
    ["Laba", formatRp(p.estimatedProfit), formatRp(p.profit)],
    ["Margin", marginText(estimatedMargin(p)), marginText(p.marginPct)],
  ]
  return (
    <section aria-labelledby="po-profit-title">
      {title}
      <div className={ui.tableWrap}>
        <table className="w-full border-collapse">
          <thead>
            <tr className={ui.theadRow}>
              <th className={ui.th}>Rincian</th>
              <th className={ui.th}>Estimasi</th>
              {latest && <th className={ui.th}>{p.isActual ? "Aktual" : "Terkini"}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, planned, now]) => (
              <tr key={label} className={ui.tr}>
                <th scope="row" className={`${ui.td} text-left font-medium`}>
                  {label}
                </th>
                <td className={ui.tdNumber}>{planned}</td>
                {latest && <td className={`${ui.tdNumber} font-semibold text-dark-900`}>{now}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="m-0 border-t border-dark-200 px-4 py-3 text-[13px] text-dark-600">
          {coveredNote(p.linesCovered, p.linesTotal)}
          {latest &&
            !p.isActual &&
            " Biaya terkini memakai harga beli rencana untuk barang yang belum dibeli."}
          {p.serviceUncounted &&
            " Jasa di PO ini belum punya pembelian, jadi biayanya belum dihitung."}{" "}
          Nilai penjualan tidak termasuk PPN dan ongkir ke klien.
        </p>
      </div>
    </section>
  )
}
