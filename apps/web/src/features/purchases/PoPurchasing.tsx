import { Link } from "@tanstack/react-router"
import { useState } from "react"
import EntityLink from "@/components/shared/EntityLink"
import LoadingState from "@/components/shared/LoadingState"
import NavTrail from "@/components/shared/NavTrail"
import NotFoundState from "@/components/shared/NotFoundState"
import RouteErrorFallback from "@/components/shared/RouteErrorFallback"
import SearchInput from "@/components/shared/SearchInput"
import StatusBadge from "@/components/shared/StatusBadge"
import { TableEmptyRow } from "@/components/shared/TableStates"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useMe } from "@/features/auth/hooks"
import InternalNote from "@/features/quotations/InternalNote"
import ReturnStockModal from "@/features/stock/ReturnStockModal"
import TakeStockModal from "@/features/stock/TakeStockModal"
import { useTrailState } from "@/hooks/useNavTrail"
import { isMissing } from "@/lib/errors"
import { formatDate, formatNumber, toNum } from "@/lib/format"
import { listCrumb } from "@/lib/nav-trail"
import { canWriteCatalog } from "@/lib/rbac"
import { toast } from "@/lib/toast"
import { chip, linkAction, ui } from "@/lib/ui"
import { useListScreen } from "@/lib/useListScreen"
import type { PoCoverage, PoLineCoverage, PurchaseRow } from "@/types/api"
import { downloadPoPdf } from "./api"
import CancelPurchaseModal from "./CancelPurchaseModal"
import { usePoCoverage, usePurchaseMove } from "./hooks"
import { poRowSchema } from "./list-search"
import { poLabel } from "./purchaseNeeds"
import {
  canReorder,
  needsReceipt,
  PURCHASE_BADGE,
  poRowCounts,
  purchaseView,
  ROW_BADGE,
  searchPoRows,
} from "./purchaseStatus"
import ReceiptFile from "./ReceiptFile"
import ReceiveModal from "./ReceiveModal"

const fallback = [listCrumb("/purchases")]

export default function PoPurchasing({ poId }: { poId: number }) {
  const { data, isLoading, error, refetch } = usePoCoverage(poId)
  if (!data) {
    if (isLoading) return <LoadingState label="Memuat pembelian PO..." />
    if (error && !isMissing(error)) {
      return <RouteErrorFallback error={error} reset={() => void refetch()} />
    }
    return <NotFoundState title="Pembelian PO Tidak Ditemukan" size="page" />
  }
  return <PoPurchasingContent po={data} />
}

function PoPurchasingContent({ po }: { po: PoCoverage }) {
  const canWrite = canWriteCatalog(useMe().data?.role)
  const trail = useTrailState()
  const [saving, setSaving] = useState(false)
  const name = poLabel(po.poNumber)
  const toBuy = po.rows.some((r) => r.status === "open" || r.status === "cancelled")

  async function download() {
    setSaving(true)
    try {
      const file = `Purchase List ${name}`.replace(/[^A-Za-z0-9._-]+/g, "_")
      await downloadPoPdf(po.poId, `${file}.pdf`)
    } catch {
      toast.error("Gagal mengunduh daftar pembelian.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className={ui.pageContent}>
      <NavTrail current={`Pembelian ${name}`} fallback={fallback} />

      <div className={ui.detailHeader}>
        <div className={ui.detailHeaderLeft}>
          <div className="min-w-0">
            <h1 className={ui.detailTitle}>Pembelian {name}</h1>
            <div className={ui.metaRow}>
              <span className={ui.metaText}>Klien: {po.clientName}</span>
              <span className={ui.metaText}>Tanggal PO: {formatDate(po.poDate)}</span>
              <span className={ui.metaText}>
                <EntityLink kind="purchaseOrder" quotationId={po.quotationId}>
                  Lihat PO
                </EntityLink>
              </span>
            </div>
          </div>
        </div>
        <div className={ui.detailActions}>
          <button
            type="button"
            className={ui.btnOutline}
            disabled={saving}
            onClick={() => void download()}
          >
            {saving ? "Mengunduh..." : "Unduh PDF"}
          </button>
          {canWrite && toBuy && (
            <Link
              to="/purchase-needs"
              search={{ po: po.poId }}
              state={trail}
              className={`${ui.btnPrimary} no-underline`}
            >
              Tambah Pembelian
            </Link>
          )}
        </div>
      </div>

      {po.purchases.length > 0 && (
        <section aria-labelledby="po-purchases" className="flex flex-col gap-3">
          <h2 id="po-purchases" className={ui.sectionTitle}>
            Nota Pembelian
          </h2>
          <PoPurchases rows={po.purchases} canWrite={canWrite} />
        </section>
      )}

      <section aria-labelledby="po-goods" className="flex flex-col gap-3">
        <h2 id="po-goods" className={ui.sectionTitle}>
          Daftar Barang
        </h2>
        <Goods po={po} canWrite={canWrite} />
      </section>
    </div>
  )
}

// In the PO's own order.
function Goods({ po, canWrite }: { po: PoCoverage; canWrite: boolean }) {
  // Ids, so a reload stays live
  const [taking, setTaking] = useState<number | null>(null)
  const [returning, setReturning] = useState<number | null>(null)
  const takeLine = po.lines.find((l) => l.poItemId === taking)
  const returnLine = po.lines.find((l) => l.poItemId === returning)
  const acts = canWrite && po.lines.some((l) => canTake(l) || canReturn(l))
  const cols = acts ? 7 : 6
  const list = useListScreen(poRowSchema, "/purchases/po/$id")
  const { status } = list.filters
  const found = searchPoRows(po.rows, list.search)
  const counts = poRowCounts(found)
  const rows = status ? found.filter((r) => r.status === status) : found
  // A picked status stays, even at 0.
  const pick = (next: typeof status) => list.applyFilters({ status: next })
  return (
    <>
      <SearchInput
        value={list.search}
        onChange={list.setSearch}
        placeholder="Cari barang, kode, vendor, atau nomor pembelian..."
      />
      <fieldset className="m-0 flex flex-wrap gap-2 border-0 p-0">
        <legend className="sr-only">Saring status barang</legend>
        <button
          type="button"
          aria-pressed={status === null}
          className={chip(status === null)}
          onClick={() => pick(null)}
        >
          Semua ({found.length})
        </button>
        {counts.map((c) => (
          <button
            key={c.status}
            type="button"
            aria-pressed={status === c.status}
            className={chip(status === c.status)}
            onClick={() => pick(status === c.status ? null : c.status)}
          >
            {c.label} ({c.count})
          </button>
        ))}
      </fieldset>
      <div className={ui.tableWrap}>
        <table className="w-full min-w-[820px] border-collapse">
          <thead>
            <tr className={ui.theadRow}>
              <th className={`${ui.th} w-[70px]`}>No</th>
              <th className={ui.th}>Nama Barang</th>
              <th className={`${ui.th} w-[90px]`}>Qty</th>
              <th className={`${ui.th} w-[90px]`}>Satuan</th>
              <th className={`${ui.th} w-[200px]`}>Vendor</th>
              <th className={`${ui.th} w-[190px]`}>Status</th>
              {acts && <th className={`${ui.th} w-[170px]`}>Aksi</th>}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <TableEmptyRow colSpan={cols}>
                {po.rows.length === 0
                  ? "PO ini tidak punya barang untuk dibeli."
                  : "Tidak ada barang yang cocok."}
              </TableEmptyRow>
            )}
            {rows.map((r, i) => (
              // A split line repeats its number.
              <tr key={`${r.poItemId}-${r.purchaseId ?? r.status}-${i}`} className={ui.tr}>
                <td className={ui.tdCenter}>{r.lineNumber}</td>
                <td className={ui.td}>
                  {r.itemCode ? `${r.itemCode} - ${r.itemName}` : r.itemName}
                  <InternalNote note={r.internalNote} />
                </td>
                <td className={ui.tdCenter}>{formatNumber(r.qty)}</td>
                <td className={ui.tdCenter}>{r.unitCode ?? "-"}</td>
                <td className={ui.td}>{r.vendorName ?? "-"}</td>
                <td className={ui.tdCenter}>
                  <span className="flex flex-col items-center gap-1">
                    <StatusBadge {...ROW_BADGE[r.status]}>{r.statusLabel}</StatusBadge>
                    {r.purchaseId && (
                      <span className="text-[13px]">
                        <EntityLink kind="purchase" id={r.purchaseId}>
                          {r.purchaseNo}
                        </EntityLink>
                      </span>
                    )}
                  </span>
                </td>
                {acts && (
                  <td className={ui.tdCenter}>
                    {rows.findIndex((x) => x.poItemId === r.poItemId) === i && (
                      <StockActions
                        line={po.lines.find((l) => l.poItemId === r.poItemId)}
                        onTake={setTaking}
                        onReturn={setReturning}
                      />
                    )}
                  </td>
                )}
              </tr>
            ))}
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
      {returnLine && (
        <ReturnStockModal
          poItemId={returnLine.poItemId}
          itemName={returnLine.itemName}
          unitCode={returnLine.unitCode ?? ""}
          takenQty={returnLine.takenQty}
          onClose={() => setReturning(null)}
        />
      )}
    </>
  )
}

const canTake = (l: PoLineCoverage) => l.billed && toNum(l.openQty) > 0 && toNum(l.stockQty) > 0
const canReturn = (l: PoLineCoverage) => toNum(l.takenQty) > 0

// Once per PO line.
function StockActions({
  line,
  onTake,
  onReturn,
}: {
  line: PoLineCoverage | undefined
  onTake: (poItemId: number) => void
  onReturn: (poItemId: number) => void
}) {
  if (!line) return null
  return (
    <span className="flex flex-col items-center gap-1">
      {canTake(line) && (
        <>
          <button
            type="button"
            className={linkAction}
            aria-label={`Ambil ${line.itemName} dari stok`}
            onClick={() => onTake(line.poItemId)}
          >
            Ambil dari Stok
          </button>
          <span className="text-[13px] text-dark-500">
            Tersedia {formatNumber(line.stockQty)} {line.unitCode}
          </span>
        </>
      )}
      {canReturn(line) && (
        <button
          type="button"
          className={linkAction}
          aria-label={`Kembalikan ${line.itemName} ke stok`}
          onClick={() => onReturn(line.poItemId)}
        >
          Kembalikan ke Stok
        </button>
      )}
    </span>
  )
}

function PoPurchases({ rows, canWrite }: { rows: PurchaseRow[]; canWrite: boolean }) {
  const trail = useTrailState()
  const move = usePurchaseMove()
  const [cancelling, setCancelling] = useState<PurchaseRow | null>(null)
  // Id, so a retry reads the new version
  const [receivingId, setReceivingId] = useState<number | null>(null)
  const receiving = rows.find((r) => r.id === receivingId)

  return (
    <div className={ui.tableWrap}>
      <table className="w-full min-w-[940px] border-collapse">
        <thead>
          <tr className={ui.theadRow}>
            <th className={`${ui.th} w-[230px]`}>No. Pembelian</th>
            <th className={ui.th}>Vendor</th>
            <th className={`${ui.th} w-[130px]`}>Tanggal</th>
            <th className={`${ui.th} w-[140px]`}>Perkiraan Tiba</th>
            <th className={`${ui.th} w-[170px]`}>Status</th>
            <th className={`${ui.th} w-[170px]`}>Berkas Nota</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const view = purchaseView(p)
            const moves = p.allowedTransitions ?? []
            return (
              <tr key={p.id} className={ui.tr}>
                <td className={ui.td}>
                  <EntityLink kind="purchase" id={p.id} className="whitespace-nowrap">
                    {p.purchaseNo}
                  </EntityLink>
                </td>
                <td className={ui.td}>{p.vendorName}</td>
                <td className={`${ui.tdCenter} whitespace-nowrap`}>{formatDate(p.purchaseDate)}</td>
                <td className={`${ui.tdCenter} whitespace-nowrap`}>
                  {p.expectedDate ? formatDate(p.expectedDate) : "-"}
                </td>
                <td className={ui.tdCenter}>
                  <span className="flex flex-col items-center gap-2">
                    {canWrite && moves.length > 0 ? (
                      // A menu, arrows never change a status.
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          aria-label={`Status ${p.purchaseNo} ${p.statusLabel}, ubah status`}
                          className={`${ui.focusRing} flex min-h-10 w-full items-center justify-between rounded-md border border-dark-300 px-3 py-2 text-sm font-semibold`}
                          style={{
                            background: PURCHASE_BADGE[view].bg,
                            color: PURCHASE_BADGE[view].color,
                          }}
                          disabled={move.isPending}
                        >
                          {p.statusLabel}
                          <svg
                            width="12"
                            height="12"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            aria-hidden="true"
                          >
                            <polyline points="6 9 12 15 18 9" />
                          </svg>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                          {moves.map((t) => (
                            <DropdownMenuItem
                              key={t.to}
                              onClick={() => {
                                if (t.requiresNote) setCancelling(p)
                                else if (t.to === "received" && needsReceipt(p))
                                  setReceivingId(p.id)
                                else void move.run(p, t.to)
                              }}
                            >
                              Ubah ke {t.label}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : (
                      <StatusBadge {...PURCHASE_BADGE[view]}>{p.statusLabel}</StatusBadge>
                    )}
                    {canWrite && canReorder(p) && (
                      <Link
                        to="/purchases/add"
                        search={{ reorder: p.id }}
                        state={trail}
                        className={linkAction}
                        aria-label={`Beli ulang ${p.purchaseNo}`}
                      >
                        Beli Ulang
                      </Link>
                    )}
                  </span>
                </td>
                <td className={ui.td}>
                  <ReceiptFile p={p} canWrite={canWrite} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {receiving && <ReceiveModal p={receiving} onClose={() => setReceivingId(null)} />}
      {cancelling && <CancelPurchaseModal p={cancelling} onClose={() => setCancelling(null)} />}
    </div>
  )
}
