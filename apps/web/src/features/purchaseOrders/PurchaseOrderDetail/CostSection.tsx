import { Link } from "@tanstack/react-router"
import EntityLink from "@/components/shared/EntityLink"
import LoadError from "@/components/shared/LoadError"
import { usePoCoverage } from "@/features/purchases/hooks"
import {
  isOpenPurchase,
  PURCHASE_STATUS_LABEL,
  purchaseView,
} from "@/features/purchases/purchaseStatus"
import { useTrailState } from "@/hooks/useNavTrail"
import { formatDate, formatNumber, formatRupiah as formatRp, toNum } from "@/lib/format"
import { lookupFailure } from "@/lib/lookup"
import { ui } from "@/lib/ui"
import type { PoCostSource, PoLineCoverage } from "@/types/api"

type CostSectionProps = {
  poId: number
  // Who may open its purchases
  writes: boolean
}

// A return is stored negative.
const unsigned = (v: string) => v.replace("-", "")

const qtyOf = (v: string, unit?: string) => [formatNumber(v), unit].filter(Boolean).join(" ")

const recorded = (line: PoLineCoverage) => line.sources.filter((s) => toNum(s.qty) !== 0)

// Goods not here yet.
function sourceState(s: PoCostSource): string {
  if (!s.purchaseStatus || !isOpenPurchase(s.purchaseStatus)) return ""
  const view = purchaseView({ status: s.purchaseStatus, late: s.purchaseLate === true })
  return `, ${PURCHASE_STATUS_LABEL[view].toLowerCase()}`
}

function CostLine({ line }: { line: PoLineCoverage }) {
  const unit = line.unitCode
  return (
    <tr className={ui.tr}>
      <td className={`${ui.td} min-w-56`}>
        <div className="font-medium text-dark-900">
          {line.lineNumber}. {line.itemName}
        </div>
        {!line.billed && <div className="text-[13px] text-dark-600">Tidak ditagih di PO ini.</div>}
        {toNum(line.stockQty) > 0 && (
          <div className="text-[13px] text-dark-600">
            Stok tersedia {qtyOf(line.stockQty, unit)}
          </div>
        )}
      </td>
      <td className={ui.td}>
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {recorded(line).map((s, i) => (
            <li key={`${s.kind}-${s.purchaseLineId ?? i}`} className="flex flex-wrap gap-x-2">
              {s.kind === "purchase" ? (
                <>
                  <EntityLink kind="purchase" id={s.purchaseId}>
                    {s.purchaseNo}
                  </EntityLink>
                  <span>
                    {s.vendorName}, {qtyOf(s.qty, unit)}, {formatRp(s.cost)}, {formatDate(s.date)}
                    {sourceState(s)}
                  </span>
                </>
              ) : (
                <span>
                  {toNum(s.qty) < 0 ? "Dikembalikan ke stok" : "Diambil dari stok"}{" "}
                  {qtyOf(unsigned(s.qty), unit)}, {formatRp(unsigned(s.cost))}, {formatDate(s.date)}
                </span>
              )}
            </li>
          ))}
        </ul>
      </td>
      <td className={ui.tdNumber}>{qtyOf(line.qty, unit)}</td>
      <td className={`${ui.tdNumber} font-semibold text-dark-900`}>{formatNumber(line.openQty)}</td>
      <td className={ui.tdNumber}>{formatRp(line.actualCost)}</td>
    </tr>
  )
}

// Read only, changed under Purchases.
export default function CostSection({ poId, writes }: CostSectionProps) {
  const query = usePoCoverage(poId)
  const lines = query.data?.lines ?? []
  // Untouched lines are only counted.
  const shown = lines.filter((l) => recorded(l).length > 0 || toNum(l.stockQty) > 0)
  const untouched = lines.length - shown.length
  const failure = lookupFailure(query)
  const trail = useTrailState()
  return (
    <section aria-labelledby="po-costs-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="po-costs-title" className={ui.sectionTitle}>
          Pembelian dan Stok
        </h2>
        {writes && (
          <Link
            to="/purchases/po/$id"
            params={{ id: String(poId) }}
            state={trail}
            className={`${ui.btnOutline} no-underline`}
          >
            Kelola Pembelian
          </Link>
        )}
      </div>
      {shown.length > 0 && (
        <div className={ui.tableWrap}>
          <table className="w-full min-w-[820px] border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <th className={ui.th}>Produk</th>
                <th className={ui.th}>Asal Barang</th>
                <th className={ui.th}>Jumlah</th>
                <th className={ui.th}>Belum Diterima</th>
                <th className={ui.th}>Biaya Aktual</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((line) => (
                <CostLine key={line.poItemId} line={line} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {failure && <LoadError message="Gagal memuat pembelian PO." {...failure} />}
      {query.isLoading && <p className="m-0 text-sm text-dark-600">Memuat pembelian PO...</p>}
      {untouched > 0 && (
        <p className="m-0 text-sm text-dark-600">
          {shown.length > 0
            ? `Ada ${untouched} produk lain yang belum dibeli atau diambil dari stok.`
            : "Belum ada produk yang dibeli atau diambil dari stok."}
        </p>
      )}
    </section>
  )
}
