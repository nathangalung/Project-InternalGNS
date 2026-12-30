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
import { useTrailState } from "@/hooks/useNavTrail"
import { isMissing } from "@/lib/errors"
import { formatDate, formatNumber } from "@/lib/format"
import { listCrumb } from "@/lib/nav-trail"
import { canWriteCatalog } from "@/lib/rbac"
import { toast } from "@/lib/toast"
import { chip, linkAction, ui } from "@/lib/ui"
import { useListScreen } from "@/lib/useListScreen"
import type { PoCoverage, PurchaseRow } from "@/types/api"
import { downloadPoPdf } from "./api"
import CancelPurchaseModal from "./CancelPurchaseModal"
import {
  canBuyAgain,
  missingNota,
  PURCHASE_BADGE,
  poLabel,
  poRowCounts,
  purchaseView,
  ROW_BADGE,
  searchPoRows,
} from "./helpers"
import { usePoCoverage, usePurchaseMove } from "./hooks"
import { poRowSchema } from "./list-search"
import NoNotaBadge from "./NoNotaBadge"
import ReceiptFile from "./ReceiptFile"
import ReceiveModal from "./ReceiveModal"

const fallback = [listCrumb("/purchases")]

export default function PoPurchasing({ poId }: { poId: number }) {
  const { data, isLoading, error, refetch } = usePoCoverage(poId)
  if (!data) {
    if (isLoading) return <LoadingState label="Memuat pembelian PO…" />
    if (error && !isMissing(error)) {
      return <RouteErrorFallback error={error} reset={() => void refetch()} />
    }
    return <NotFoundState title="Pembelian PO Tidak Ditemukan" size="page" />
  }
  return <Body po={data} />
}

function Body({ po }: { po: PoCoverage }) {
  const canWrite = canWriteCatalog(useMe().data?.role)
  const trail = useTrailState()
  const [saving, setSaving] = useState(false)
  const name = poLabel(po.poNumber)
  const toBuy = po.rows.some((r) => r.status === "open" || r.status === "cancelled")

  async function download() {
    setSaving(true)
    try {
      const file = `Daftar Pembelian ${name}`.replace(/[^A-Za-z0-9._-]+/g, "_")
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

      <section aria-labelledby="po-goods" className="flex flex-col gap-3">
        <h2 id="po-goods" className={ui.sectionTitle}>
          Daftar Barang
        </h2>
        <Goods po={po} />
      </section>

      <section aria-labelledby="po-notas" className="flex flex-col gap-3">
        <h2 id="po-notas" className={ui.sectionTitle}>
          Nota Pembelian
        </h2>
        <Notas rows={po.purchases} canWrite={canWrite} />
      </section>
    </div>
  )
}

// In the PO's own order.
function Goods({ po }: { po: PoCoverage }) {
  const list = useListScreen(poRowSchema, "/purchases/po/$id")
  const { status } = list.filters
  const found = searchPoRows(po.rows, list.search)
  const counts = poRowCounts(found)
  const rows = status ? found.filter((r) => r.status === status) : found
  // A picked status stays, even at zero.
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
              <th className={`${ui.thCenter} w-[70px]`}>No</th>
              <th className={ui.thCenter}>Nama Barang</th>
              <th className={`${ui.thCenter} w-[90px]`}>Qty</th>
              <th className={`${ui.thCenter} w-[90px]`}>Satuan</th>
              <th className={`${ui.thCenter} w-[200px]`}>Vendor</th>
              <th className={`${ui.thCenter} w-[190px]`}>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <TableEmptyRow colSpan={6}>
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
                <td className={ui.tdCenter}>{r.vendorName ?? "-"}</td>
                <td className={ui.tdCenter}>
                  <span className="flex flex-col items-center gap-1">
                    <StatusBadge {...ROW_BADGE[r.status]}>{r.statusLabel}</StatusBadge>
                    {r.purchaseId && (
                      <span className="text-[12px]">
                        <EntityLink kind="purchase" id={r.purchaseId}>
                          {r.purchaseNo}
                        </EntityLink>
                      </span>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

function Notas({ rows, canWrite }: { rows: PurchaseRow[]; canWrite: boolean }) {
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
            <th className={`${ui.thCenter} w-[230px]`}>No. Pembelian</th>
            <th className={ui.thCenter}>Vendor</th>
            <th className={`${ui.thCenter} w-[130px]`}>Tanggal</th>
            <th className={`${ui.thCenter} w-[140px]`}>Perkiraan Tiba</th>
            <th className={`${ui.thCenter} w-[170px]`}>Status</th>
            <th className={`${ui.thCenter} w-[170px]`}>Berkas Nota</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <TableEmptyRow colSpan={6}>Belum ada nota pembelian untuk PO ini.</TableEmptyRow>
          )}
          {rows.map((p) => {
            const view = purchaseView(p)
            const moves = p.allowedTransitions ?? []
            return (
              <tr key={p.id} className={ui.tr}>
                <td className={ui.tdCenter}>
                  <EntityLink kind="purchase" id={p.id}>
                    {p.purchaseNo}
                  </EntityLink>
                </td>
                <td className={ui.tdCenter}>{p.vendorName}</td>
                <td className={ui.tdCenter}>{formatDate(p.purchaseDate)}</td>
                <td className={ui.tdCenter}>{p.expectedDate ? formatDate(p.expectedDate) : "-"}</td>
                <td className={ui.tdCenter}>
                  <span className="flex flex-col items-center gap-2">
                    {canWrite && moves.length > 0 ? (
                      // A menu, arrows never change a status.
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          aria-label={`Status ${p.purchaseNo} ${p.statusLabel}, ubah status`}
                          className={`${ui.focusRing} flex min-h-10 w-full items-center justify-between rounded-md border border-dark-300 px-3 py-2 text-sm font-bold`}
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
                                else if (t.to === "received" && missingNota(p)) setReceivingId(p.id)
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
                    {canWrite && canBuyAgain(p) && (
                      <Link
                        to="/purchases/add"
                        search={{ again: p.id }}
                        state={trail}
                        className={linkAction}
                        aria-label={`Beli ulang ${p.purchaseNo}`}
                      >
                        Beli Ulang
                      </Link>
                    )}
                  </span>
                </td>
                <td className={ui.tdCenter}>
                  <span className="flex flex-col items-center gap-1">
                    <NoNotaBadge p={p} />
                    <ReceiptFile p={p} canWrite={canWrite} />
                  </span>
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
