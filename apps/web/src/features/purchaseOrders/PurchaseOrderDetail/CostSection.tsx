import { Link } from "@tanstack/react-router"
import { useState } from "react"
import EntityLink from "@/components/shared/EntityLink"
import LoadError from "@/components/shared/LoadError"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { isOpenPurchase, PURCHASE_STATUS_LABEL, purchaseView } from "@/features/purchases/helpers"
import { usePoCoverage } from "@/features/purchases/hooks"
import MoveToStockModal from "@/features/purchases/MoveToStockModal"
import { qe } from "@/features/quotations/wizard-styles"
import TakeStockModal from "@/features/stock/TakeStockModal"
import { useTrailState } from "@/hooks/useNavTrail"
import { formatDate, formatNumber, formatRupiah as formatRp, toNum } from "@/lib/format"
import { lookupFailure } from "@/lib/lookup"
import { ui } from "@/lib/ui"
import type { PoCostSource, PoLineCoverage } from "@/types/api"
import ReturnStockModal from "./ReturnStockModal"

type CostSectionProps = {
  poId: number
  // Cancelled POs take no purchase
  cancelled: boolean
  // Purchase and stock writers act
  writes: boolean
}

const textBtn = `rounded-sm text-xs font-semibold text-primary-700 hover:underline ${ui.focusRing}`

// A return is stored negative.
const unsigned = (v: string) => v.replace("-", "")

const qtyOf = (v: string, unit?: string) => [formatNumber(v), unit].filter(Boolean).join(" ")

// Goods not here yet.
function sourceState(s: PoCostSource): string {
  if (!s.purchaseStatus || !isOpenPurchase(s.purchaseStatus)) return ""
  const view = purchaseView({ status: s.purchaseStatus, late: s.purchaseLate === true })
  return `, ${PURCHASE_STATUS_LABEL[view].toLowerCase()}`
}

// Pembelian dan Stok per line.
export default function CostSection({ poId, cancelled, writes }: CostSectionProps) {
  const query = usePoCoverage(poId)
  const lines = query.data?.lines ?? []
  const failure = lookupFailure(query)
  const trail = useTrailState()
  // Ids, so a reload stays live
  const [taking, setTaking] = useState<number | null>(null)
  const [moving, setMoving] = useState<number | null>(null)
  const [returning, setReturning] = useState<PoLineCoverage | null>(null)
  const cols = writes ? 8 : 7
  const takeLine = lines.find((l) => l.poItemId === taking)
  const moveLine = lines.find((l) => l.sources.some((s) => s.purchaseLineId === moving))
  const moveFrom =
    moving === null ? undefined : moveLine?.sources.find((s) => s.purchaseLineId === moving)

  return (
    <section id="pembelian-stok" aria-labelledby="po-costs-title">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="po-costs-title" className={qe.sectionTitle}>
          Pembelian dan Stok
        </h2>
        <div className="flex flex-wrap items-center gap-4">
          {writes && (
            <span className="text-sm">
              <EntityLink kind="poPurchasing" id={poId}>
                Lihat Monitoring Pembelian
              </EntityLink>
            </span>
          )}
          {writes && !cancelled && (
            <Link
              to="/purchase-needs"
              search={{ po: poId }}
              state={trail}
              className={`${ui.btnOutline} no-underline`}
            >
              Tambah Pembelian
            </Link>
          )}
        </div>
      </div>
      <div className={ui.tableWrap}>
        <table className="w-full min-w-[860px] border-collapse">
          <thead>
            <tr className={ui.theadRow}>
              <th className={`${ui.thCenter} w-[260px]`}>Produk</th>
              <th className={ui.thCenter}>Jumlah</th>
              <th className={ui.thCenter}>Diterima</th>
              <th className={ui.thCenter}>Dari Stok</th>
              <th className={ui.thCenter}>Dipesan</th>
              <th className={ui.thCenter}>Belum Diterima</th>
              <th className={ui.thCenter}>Biaya Aktual</th>
              {writes && <th className={ui.thCenter}>Aksi</th>}
            </tr>
          </thead>
          <tbody>
            {query.isLoading && <TableLoadingRow colSpan={cols} />}
            {failure && (
              <tr>
                <td colSpan={cols} className={ui.td}>
                  <LoadError message="Gagal memuat pembelian PO." {...failure} />
                </td>
              </tr>
            )}
            {query.isSuccess && lines.length === 0 && (
              <TableEmptyRow colSpan={cols}>PO ini belum punya produk.</TableEmptyRow>
            )}
            {lines.map((line) => {
              const unit = line.unitCode
              const canTake =
                writes &&
                !cancelled &&
                line.billed &&
                toNum(line.openQty) > 0 &&
                toNum(line.stockQty) > 0
              return (
                <tr key={line.poItemId} className={ui.tr}>
                  <td className={ui.td}>
                    <div className="font-medium text-[#191C1E]">
                      {line.lineNumber}. {line.itemName}
                    </div>
                    {!line.billed && (
                      <div className="text-xs text-dark-500">Tidak ditagih di PO ini.</div>
                    )}
                    {toNum(line.stockQty) > 0 && (
                      <div className="text-xs text-dark-500">
                        Stok tersedia {qtyOf(line.stockQty, unit)}
                      </div>
                    )}
                    <ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0 text-xs">
                      {line.sources
                        .filter((s) => toNum(s.qty) !== 0)
                        .map((s, i) => (
                          <li
                            key={`${s.kind}-${s.purchaseLineId ?? i}`}
                            className="flex flex-wrap gap-x-2"
                          >
                            {s.kind === "purchase" ? (
                              <>
                                <EntityLink kind="purchase" id={s.purchaseId}>
                                  {s.purchaseNo}
                                </EntityLink>
                                <span>
                                  {s.vendorName}, {qtyOf(s.qty, unit)}, {formatRp(s.cost)},{" "}
                                  {formatDate(s.date)}
                                  {sourceState(s)}
                                </span>
                                {writes &&
                                  line.kind === "goods" &&
                                  toNum(s.qty) > 0 &&
                                  s.purchaseStatus !== "cancelled" && (
                                    <button
                                      type="button"
                                      className={textBtn}
                                      aria-label={`Pindahkan ${s.purchaseNo} ke stok`}
                                      onClick={() => setMoving(s.purchaseLineId ?? null)}
                                    >
                                      Pindahkan ke Stok
                                    </button>
                                  )}
                              </>
                            ) : (
                              <span>
                                {toNum(s.qty) < 0 ? "Dikembalikan ke stok" : "Diambil dari stok"}{" "}
                                {qtyOf(unsigned(s.qty), unit)}, {formatRp(unsigned(s.cost))},{" "}
                                {formatDate(s.date)}
                              </span>
                            )}
                          </li>
                        ))}
                    </ul>
                  </td>
                  <td className={ui.tdCenter}>{qtyOf(line.qty, unit)}</td>
                  <td className={ui.tdCenter}>{formatNumber(line.receivedQty)}</td>
                  <td className={ui.tdCenter}>{formatNumber(line.takenQty)}</td>
                  <td className={ui.tdCenter}>{formatNumber(line.orderedQty)}</td>
                  <td className={`${ui.tdCenter} font-bold text-[#191C1E]`}>
                    {formatNumber(line.openQty)}
                  </td>
                  <td className={ui.tdCenter}>{formatRp(line.actualCost)}</td>
                  {writes && (
                    <td className={ui.tdCenter}>
                      <div className="flex flex-col items-center gap-2">
                        {canTake && (
                          <button
                            type="button"
                            className={textBtn}
                            aria-label={`Ambil ${line.itemName} dari stok`}
                            onClick={() => setTaking(line.poItemId)}
                          >
                            Ambil dari Stok
                          </button>
                        )}
                        {toNum(line.takenQty) > 0 && (
                          <button
                            type="button"
                            className={textBtn}
                            aria-label={`Kembalikan ${line.itemName} ke stok`}
                            onClick={() => setReturning(line)}
                          >
                            Kembalikan ke Stok
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {takeLine && (
        <TakeStockModal
          need={{
            poItemId: takeLine.poItemId,
            itemName: takeLine.itemName,
            unitCode: takeLine.unitCode ?? "",
            openQty: takeLine.openQty,
            stockQty: takeLine.stockQty,
          }}
          onClose={() => setTaking(null)}
        />
      )}
      {moveLine && moveFrom?.purchaseId !== undefined && moving !== null && (
        <MoveToStockModal
          purchaseId={moveFrom.purchaseId}
          rowVersion={moveFrom.purchaseRowVersion ?? 0}
          status={moveFrom.purchaseStatus ?? "received"}
          line={{
            id: moving,
            itemName: moveLine.itemName,
            unitCode: moveLine.unitCode ?? "",
            qty: moveFrom.qty,
          }}
          onClose={() => setMoving(null)}
        />
      )}
      {returning && (
        <ReturnStockModal
          poItemId={returning.poItemId}
          itemName={returning.itemName}
          unitCode={returning.unitCode ?? ""}
          takenQty={returning.takenQty}
          onClose={() => setReturning(null)}
        />
      )}
    </section>
  )
}
