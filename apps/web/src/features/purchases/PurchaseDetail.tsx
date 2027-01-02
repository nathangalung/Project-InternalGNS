import { Link } from "@tanstack/react-router"
import { useState } from "react"
import EntityLink from "@/components/shared/EntityLink"
import HistoryTimeline from "@/components/shared/HistoryTimeline"
import LoadingState from "@/components/shared/LoadingState"
import NavTrail from "@/components/shared/NavTrail"
import NotFoundState from "@/components/shared/NotFoundState"
import RouteErrorFallback from "@/components/shared/RouteErrorFallback"
import StatusBadge from "@/components/shared/StatusBadge"
import { useMe } from "@/features/auth/hooks"
import { costMissing } from "@/features/items/itemKinds"
import PaymentsCard from "@/features/ledger/PaymentsCard"
import { useTrailState } from "@/hooks/useNavTrail"
import { isMissing } from "@/lib/errors"
import { formatDate, formatDateTime, formatNumber, formatRupiah, toNum } from "@/lib/format"
import { listCrumb } from "@/lib/nav-trail"
import { canWriteCatalog, managesInvoices } from "@/lib/rbac"
import { ui } from "@/lib/ui"
import type {
  PurchaseHistoryEntry,
  PurchaseLineRow,
  PurchaseRow,
  PurchaseStatus,
} from "@/types/api"
import CancelPurchaseModal from "./CancelPurchaseModal"
import { usePurchase, usePurchaseHistory, usePurchaseMove } from "./hooks"
import MoveToStockModal from "./MoveToStockModal"
import { PRICE_MISSING } from "./purchaseInput"
import { poLabel } from "./purchaseNeeds"
import {
  canReorder,
  isOpenPurchase,
  needsReceipt,
  PURCHASE_BADGE,
  PURCHASE_STATUS_LABEL,
  purchaseView,
} from "./purchaseStatus"
import ReceiptFile from "./ReceiptFile"
import ReceiveModal from "./ReceiveModal"

export type PurchaseDetailProps = { purchaseId: number }

const fallback = [listCrumb("/purchases/receipts")]

// Move button names.
const MOVE_LABEL: Record<PurchaseStatus, string> = {
  ordered: "Kembalikan ke Dipesan",
  shipped: "Tandai Dikirim",
  received: "Terima Barang",
  cancelled: "Batalkan Pembelian",
}

export default function PurchaseDetail({ purchaseId }: PurchaseDetailProps) {
  const { data, isLoading, error, refetch } = usePurchase(purchaseId)
  if (!data) {
    if (isLoading) return <LoadingState label="Memuat pembelian..." />
    if (error && !isMissing(error)) {
      return <RouteErrorFallback error={error} reset={() => void refetch()} />
    }
    return <NotFoundState title="Pembelian Tidak Ditemukan" size="page" />
  }
  return <PurchaseDetailContent p={data} />
}

function PurchaseDetailContent({ p }: { p: PurchaseRow }) {
  const role = useMe().data?.role
  const canWrite = canWriteCatalog(role)
  const trail = useTrailState()
  const move = usePurchaseMove()
  const [cancelling, setCancelling] = useState(false)
  const [receiving, setReceiving] = useState(false)
  const [moving, setMoving] = useState<number | null>(null)
  const lines = p.lines ?? []
  // Goods bought for a PO line.
  const movable = (l: (typeof lines)[number]) =>
    canWrite &&
    p.status !== "cancelled" &&
    l.kind === "goods" &&
    !!l.poItemId &&
    Number(l.poQty) > 0
  const acts = lines.some(movable)
  const movingLine = lines.find((l) => l.id === moving)
  const badge = PURCHASE_BADGE[purchaseView(p)]

  return (
    <div className={ui.pageContent}>
      <NavTrail current={`Pembelian ${p.purchaseNo}`} fallback={fallback} />

      <div className={ui.detailHeader}>
        <div className={ui.detailHeaderLeft}>
          <div className="min-w-0">
            <h1 className={ui.detailTitle}>
              Pembelian <span className="inline-block">{p.purchaseNo}</span>
            </h1>
            <div className={ui.metaRow}>
              <span className={ui.metaText}>Tanggal: {formatDate(p.purchaseDate)}</span>
              <span className={ui.metaText}>
                Vendor:{" "}
                <EntityLink kind="vendor" id={p.vendorId} tone="name">
                  {p.vendorName}
                </EntityLink>
              </span>
              <span className={ui.metaText}>No. Nota: {p.receiptNo ?? "-"}</span>
              {p.expectedDate && (
                <span className={ui.metaText}>Perkiraan Tiba: {formatDate(p.expectedDate)}</span>
              )}
              <span className={ui.metaText}>
                Berkas Nota: <ReceiptFile p={p} canWrite={canWrite} />
              </span>
              <StatusBadge bg={badge.bg} color={badge.color}>
                {p.statusLabel}
              </StatusBadge>
            </div>
          </div>
        </div>
        {canWrite && (
          <div className={`${ui.detailActions} flex-wrap justify-end max-sm:justify-start`}>
            {canReorder(p) && (
              <Link
                to="/purchases/add"
                search={{ reorder: p.id }}
                state={trail}
                className={`${ui.btnOutline} no-underline`}
              >
                Beli Ulang
              </Link>
            )}
            {isOpenPurchase(p.status) && (
              <Link
                to="/purchases/$id/edit"
                params={{ id: String(p.id) }}
                state={trail}
                className={`${ui.btnOutline} no-underline`}
              >
                Ubah
              </Link>
            )}
            {(p.allowedTransitions ?? []).map((t) => (
              <button
                key={t.to}
                type="button"
                className={t.to === "received" ? ui.btnPrimary : ui.btnOutline}
                disabled={move.isPending}
                onClick={() => {
                  if (t.requiresNote) setCancelling(true)
                  else if (t.to === "received" && needsReceipt(p)) setReceiving(true)
                  else void move.run(p, t.to)
                }}
              >
                {MOVE_LABEL[t.to]}
              </button>
            ))}
          </div>
        )}
      </div>

      {p.cancelReason && (
        <p role="note" className="m-0 rounded-md bg-red-100 p-4 text-sm text-red-800">
          Alasan pembatalan: {p.cancelReason}
        </p>
      )}

      <div className={ui.tableWrap}>
        <table className="w-full min-w-[980px] border-collapse">
          <thead>
            <tr className={ui.theadRow}>
              <th className={`${ui.th} w-[240px]`}>Produk</th>
              <th className={`${ui.th} w-[90px]`}>Jumlah</th>
              <th className={`${ui.th} w-[130px]`}>Harga Satuan</th>
              <th className={`${ui.th} w-[130px]`}>Total</th>
              <th className={`${ui.thTight} w-[140px]`}>Harga Modal Per Satuan</th>
              <th className={`${ui.th} w-[220px]`}>Untuk</th>
              {acts && <th className={`${ui.th} w-[170px]`}>Pindahkan ke Stok</th>}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className={ui.tr}>
                <td className={ui.td}>
                  <EntityLink kind="product" id={l.itemId} tone="name">
                    {l.itemCode ? `${l.itemCode} - ${l.itemName}` : l.itemName}
                  </EntityLink>
                </td>
                <td className={ui.tdCenter}>
                  {formatNumber(l.qty)} {l.unitCode}
                </td>
                <td className={ui.tdMoney}>
                  {formatRupiah(l.unitPrice)}
                  {isOpenPurchase(p.status) && costMissing(toNum(l.unitPrice), l.kind) && (
                    <span className="block text-[13px] text-accent-800">{PRICE_MISSING}</span>
                  )}
                </td>
                <td className={ui.tdMoney}>{formatRupiah(l.lineTotal)}</td>
                <td className={`${ui.tdMoney} font-semibold`}>{formatRupiah(l.landedUnitCost)}</td>
                <td className={ui.td}>
                  <LineTarget line={l} status={p.status} />
                </td>
                {acts && (
                  <td className={ui.tdCenter}>
                    {movable(l) && (
                      <button
                        type="button"
                        className={`whitespace-nowrap rounded-sm text-sm font-semibold text-primary-700 hover:underline ${ui.focusRing}`}
                        aria-label={`Pindahkan ${l.itemName} ke stok`}
                        onClick={() => setMoving(l.id)}
                      >
                        Pindahkan ke Stok
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className={`${ui.panel} flex flex-col gap-2 sm:w-96 sm:self-end`} aria-label="Total">
        <Amount label="Total Barang" value={p.goodsTotal} />
        <Amount label="Ongkir" value={p.shippingCost} />
        {Number(p.ppnAmount) > 0 && <Amount label="PPN" value={p.ppnAmount} />}
        {Number(p.returnedAmount) > 0 && (
          <Amount label="Diretur ke Vendor" value={p.returnedAmount} minus />
        )}
        <Amount label="Total" value={p.total} strong />
      </section>

      {p.notes && (
        <section className={ui.panel}>
          <h2 className={ui.sectionTitle}>Catatan</h2>
          <p className="m-0 whitespace-pre-line text-sm text-dark-900 [overflow-wrap:anywhere]">
            {p.notes}
          </p>
        </section>
      )}

      {/* Vendor money, finance head only */}
      {managesInvoices(role) && (
        <PaymentsCard
          side="payables"
          doc={{
            id: p.id,
            no: p.purchaseNo,
            party: p.vendorName,
            total: p.total,
            rowVersion: p.rowVersion,
          }}
          payable
          cancelled={p.status === "cancelled"}
        />
      )}

      <History id={p.id} />

      {receiving && <ReceiveModal p={p} onClose={() => setReceiving(false)} />}
      {cancelling && <CancelPurchaseModal p={p} onClose={() => setCancelling(false)} />}
      {movingLine && (
        <MoveToStockModal
          purchaseId={p.id}
          rowVersion={p.rowVersion}
          status={p.status}
          line={{
            id: movingLine.id,
            itemName: movingLine.itemName,
            unitCode: movingLine.unitCode,
            qty: movingLine.poQty ?? "0",
          }}
          onClose={() => setMoving(null)}
        />
      )}
    </div>
  )
}

// PO link or stock.
function LineTarget({ line, status }: { line: PurchaseLineRow; status: PurchaseStatus }) {
  const stock = Number(line.stockQty)
  const toStock =
    stock > 0 && status !== "cancelled"
      ? `${status === "received" ? "Masuk stok" : "Akan masuk stok"} ${formatNumber(stock)} ${line.unitCode}`
      : null
  if (!line.poItemId) return <span>Stok</span>
  return (
    <span className="flex flex-col items-start gap-1">
      <span>
        <EntityLink kind="purchaseOrder" quotationId={line.quotationId}>
          {poLabel(line.poNumber)}
        </EntityLink>
        {line.clientName ? `, ${line.clientName}` : ""}
      </span>
      {/* Else the whole line */}
      {toNum(line.poQty) !== toNum(line.qty) && (
        <span className="text-[13px] text-dark-500">
          Untuk PO {formatNumber(line.poQty)} {line.unitCode}
        </span>
      )}
      {toStock && <span className="text-[13px] text-dark-500">{toStock}</span>}
    </span>
  )
}

function Amount({
  label,
  value,
  strong,
  minus,
}: {
  label: string
  value: string
  strong?: boolean
  minus?: boolean
}) {
  return (
    <div className={`flex justify-between gap-6 text-sm ${strong ? "font-semibold" : ""}`}>
      <span className="text-dark-600">{label}</span>
      <span className="text-dark-900">
        {minus ? "- " : ""}
        {formatRupiah(value)}
      </span>
    </div>
  )
}

// Same status means a move.
function historyAction(h: PurchaseHistoryEntry): string {
  if (h.fromStatus === h.toStatus && h.note) return h.note
  const label = PURCHASE_STATUS_LABEL[h.toStatus]
  return h.fromStatus ? `Status menjadi ${label}` : `Dicatat sebagai ${label}`
}

function History({ id }: { id: number }) {
  const { data } = usePurchaseHistory(id)
  const entries = (data ?? []).map((h, i) => ({
    key: i,
    date: formatDateTime(h.changedAt),
    action: historyAction(h),
    details: (
      <>
        <span className="text-sm text-dark-600">Oleh {h.changedByName}</span>
        {h.note && h.fromStatus !== h.toStatus && (
          <span className="text-sm text-dark-600">{h.note}</span>
        )}
      </>
    ),
  }))
  return <HistoryTimeline title="Riwayat" entries={entries} empty="Belum ada riwayat." />
}
