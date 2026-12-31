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
import { costMissing } from "@/features/items/helpers"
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
import {
  canBuyAgain,
  isOpenPurchase,
  missingNota,
  PRICE_MISSING,
  PURCHASE_BADGE,
  PURCHASE_STATUS_LABEL,
  poLabel,
  purchaseView,
} from "./helpers"
import { usePurchase, usePurchaseHistory, usePurchaseMove } from "./hooks"
import MoveToStockModal from "./MoveToStockModal"
import NoNotaBadge from "./NoNotaBadge"
import ReceiptFile from "./ReceiptFile"
import ReceiveModal from "./ReceiveModal"

export type PurchaseDetailProps = { purchaseId: number }

const fallback = [listCrumb("/purchases/notas")]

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
    if (isLoading) return <LoadingState label="Memuat pembelian…" />
    if (error && !isMissing(error)) {
      return <RouteErrorFallback error={error} reset={() => void refetch()} />
    }
    return <NotFoundState title="Pembelian Tidak Ditemukan" size="page" />
  }
  return <Body p={data} />
}

function Body({ p }: { p: PurchaseRow }) {
  const role = useMe().data?.role
  const canWrite = canWriteCatalog(role)
  const trail = useTrailState()
  const move = usePurchaseMove()
  const [cancelling, setCancelling] = useState(false)
  const [receiving, setReceiving] = useState(false)
  const [moving, setMoving] = useState<number | null>(null)
  const lines = p.lines ?? []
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
              <span className={ui.metaText}>Dicatat oleh: {p.createdByName}</span>
              <StatusBadge bg={badge.bg} color={badge.color}>
                {p.statusLabel}
              </StatusBadge>
              <NoNotaBadge p={p} />
            </div>
          </div>
        </div>
        {canWrite && (
          <div className={`${ui.detailActions} flex-wrap justify-end max-sm:justify-start`}>
            {canBuyAgain(p) && (
              <Link
                to="/purchases/add"
                search={{ again: p.id }}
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
                  else if (t.to === "received" && missingNota(p)) setReceiving(true)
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
        <p role="note" className="m-0 rounded-md bg-[#FEE2E2] p-4 text-sm text-[#991B1B]">
          Alasan pembatalan: {p.cancelReason}
        </p>
      )}

      <div className={ui.tableWrap}>
        <table className="w-full min-w-[1100px] border-collapse">
          <thead>
            <tr className={ui.theadRow}>
              <th className={`${ui.thCenter} w-[240px]`}>Produk</th>
              <th className={`${ui.thCenter} w-[90px]`}>Jumlah</th>
              <th className={`${ui.thCenter} w-[130px]`}>Harga Satuan</th>
              <th className={`${ui.thCenter} w-[130px]`}>Total</th>
              <th className={`${ui.thCenter} w-[120px]`}>Bagian Ongkir</th>
              <th className={`${ui.thTight} w-[140px]`}>Harga Modal Per Satuan</th>
              <th className={`${ui.thCenter} w-[220px]`}>Untuk</th>
              {canWrite && <th className={`${ui.thCenter} w-[130px]`}>Aksi</th>}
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
                <td className={ui.tdCenter}>
                  {formatRupiah(l.unitPrice)}
                  {isOpenPurchase(p.status) && costMissing(toNum(l.unitPrice), l.kind) && (
                    <span className="block text-[12px] text-[#92400E]">{PRICE_MISSING}</span>
                  )}
                </td>
                <td className={ui.tdCenter}>{formatRupiah(l.lineTotal)}</td>
                <td className={ui.tdCenter}>{formatRupiah(l.shippingShare)}</td>
                <td className={`${ui.tdCenter} font-semibold`}>{formatRupiah(l.landedUnitCost)}</td>
                <td className={ui.tdCenter}>
                  <LineTarget line={l} status={p.status} />
                </td>
                {canWrite && (
                  <td className={ui.tdCenter}>
                    {p.status !== "cancelled" &&
                      l.kind === "goods" &&
                      l.poItemId &&
                      Number(l.poQty) > 0 && (
                        <button
                          type="button"
                          className={`rounded-sm text-sm font-semibold text-primary-700 hover:underline ${ui.focusRing}`}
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

      <section className={`${ui.panel} flex flex-col gap-2 sm:items-end`} aria-label="Total">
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
    <span className="flex flex-col items-center gap-1">
      <span>
        <EntityLink kind="purchaseOrder" quotationId={line.quotationId}>
          {poLabel(line.poNumber)}
        </EntityLink>
        {line.clientName ? `, ${line.clientName}` : ""}
      </span>
      <span className="text-[12px] text-dark-500">
        Untuk PO {formatNumber(line.poQty)} {line.unitCode}
      </span>
      {toStock && <span className="text-[12px] text-dark-500">{toStock}</span>}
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
    <div
      className={`flex w-full max-w-sm justify-between gap-6 text-sm ${strong ? "font-bold" : ""}`}
    >
      <span className="text-dark-500">{label}</span>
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
    extra: (
      <>
        <span className="text-sm text-[#4A4455]">Oleh {h.changedByName}</span>
        {h.note && h.fromStatus !== h.toStatus && (
          <span className="text-sm text-[#4A4455]">{h.note}</span>
        )}
      </>
    ),
  }))
  return <HistoryTimeline title="Riwayat" entries={entries} empty="Belum ada riwayat." />
}
