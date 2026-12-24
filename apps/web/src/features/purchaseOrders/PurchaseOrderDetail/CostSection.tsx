import { Link } from "@tanstack/react-router"
import { useState } from "react"
import EntityLink from "@/components/shared/EntityLink"
import LoadError from "@/components/shared/LoadError"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { usePoCoverage } from "@/features/purchases/hooks"
import MoveToStockModal, { type MoveToStockModalProps } from "@/features/purchases/MoveToStockModal"
import { qe } from "@/features/quotations/wizard-styles"
import TakeStockModal, { type TakeStockNeed } from "@/features/stock/TakeStockModal"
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

const qtyOf = (v: string, unit?: string) => [formatNumber(v), unit].filter(Boolean).join(" ")

// Pembelian dan Stok per line.
export default function CostSection({ poId, cancelled, writes }: CostSectionProps) {
  const query = usePoCoverage(poId)
  const lines = query.data?.lines ?? []
  const failure = lookupFailure(query)
  const trail = useTrailState()
  const [taking, setTaking] = useState<TakeStockNeed | null>(null)
  const [moving, setMoving] = useState<Omit<MoveToStockModalProps, "onClose"> | null>(null)
  const [returning, setReturning] = useState<PoLineCoverage | null>(null)
  const cols = writes ? 8 : 7

  function moveSource(line: PoLineCoverage, s: PoCostSource) {
    if (s.purchaseId === undefined || s.purchaseLineId === undefined) return
    setMoving({
      purchaseId: s.purchaseId,
      rowVersion: s.purchaseRowVersion ?? 0,
      line: {
        id: s.purchaseLineId,
        itemName: line.itemName,
        unitCode: line.unitCode ?? "",
        qty: s.qty,
      },
    })
  }

  return (
    <section id="pembelian-stok" aria-labelledby="po-costs-title">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="po-costs-title" className={qe.sectionTitle}>
          Pembelian dan Stok
        </h2>
        {writes && !cancelled && (
          <Link
            to="/purchases/add"
            search={{ po: poId }}
            state={trail}
            className={`${ui.btnOutline} no-underline`}
          >
            Buat Pembelian
          </Link>
        )}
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
              <th className={ui.thCenter}>Sisa</th>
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
                      {line.sources.map((s, i) => (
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
                                {s.purchaseStatus === "ordered" ? ", dipesan" : ""}
                              </span>
                              {writes &&
                                line.kind === "goods" &&
                                toNum(s.qty) > 0 &&
                                s.purchaseStatus !== "cancelled" && (
                                  <button
                                    type="button"
                                    className={textBtn}
                                    aria-label={`Pindahkan ${s.purchaseNo} ke stok`}
                                    onClick={() => moveSource(line, s)}
                                  >
                                    Pindahkan ke Stok
                                  </button>
                                )}
                            </>
                          ) : (
                            <span>
                              Diambil dari stok {qtyOf(s.qty, unit)}, {formatRp(s.cost)},{" "}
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
                            onClick={() =>
                              setTaking({
                                poItemId: line.poItemId,
                                itemName: line.itemName,
                                unitCode: unit ?? "",
                                openQty: line.openQty,
                                stockQty: line.stockQty,
                              })
                            }
                          >
                            Ambil dari Stok
                          </button>
                        )}
                        {toNum(line.takenQty) > 0 && (
                          <button
                            type="button"
                            className={textBtn}
                            aria-label={`Pindahkan ${line.itemName} yang diambil ke stok`}
                            onClick={() => setReturning(line)}
                          >
                            Pindahkan ke Stok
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

      {taking && <TakeStockModal need={taking} onClose={() => setTaking(null)} />}
      {moving && <MoveToStockModal {...moving} onClose={() => setMoving(null)} />}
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
