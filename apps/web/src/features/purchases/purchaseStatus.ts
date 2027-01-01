import { TONE } from "@/lib/badge-tone"
import { formatNumber, toNum } from "@/lib/format"
import type { PoMonitorRow, PoRowStatus, PurchaseRow, PurchaseStatus } from "@/types/api"
import { PO_ROW_STATUSES, type PoProgressView, type PurchaseView } from "./list-search"

export const PURCHASE_STATUS_LABEL: Record<PurchaseView, string> = {
  ordered: "Dipesan",
  shipped: "Dikirim",
  late: "Terlambat",
  received: "Diterima",
  cancelled: "Dibatalkan",
}

export const PO_PROGRESS_LABEL: Record<PoProgressView, string> = {
  need: "Perlu Dibeli",
  waiting: "Menunggu Barang",
  late: "Ada yang Terlambat",
  done: "Lengkap",
}

type Badge = { bg: string; color: string }

export const PURCHASE_BADGE: Record<PurchaseView, Badge> = {
  ordered: TONE.amber,
  shipped: TONE.blue,
  late: TONE.orange,
  received: TONE.green,
  cancelled: TONE.red,
}

// A barang on a PO.
export const ROW_BADGE: Record<PoRowStatus, Badge> = {
  ...PURCHASE_BADGE,
  open: TONE.gray,
  stock: TONE.navy,
}

export const PO_PROGRESS_BADGE: Record<PoProgressView, Badge> = {
  need: PURCHASE_BADGE.ordered,
  waiting: PURCHASE_BADGE.shipped,
  late: PURCHASE_BADGE.late,
  done: PURCHASE_BADGE.received,
}

type PurchaseState = Pick<PurchaseRow, "status" | "late">

export function purchaseView(p: PurchaseState): PurchaseView {
  return p.late ? "late" : p.status
}

// Late or cancelled, so buy again.
export function canReorder(p: PurchaseState): boolean {
  return p.late || p.status === "cancelled"
}

export const RECEIPT_REQUIRED = "Unggah berkas nota dulu sebelum barang diterima."

// Cancelled notas need none.
export function missingReceipt(p: Pick<PurchaseRow, "status" | "receiptObjectKey">): boolean {
  return p.status !== "cancelled" && !p.receiptObjectKey
}

// Received notas are frozen, ask first.
export function needsReceipt(
  p: Pick<PurchaseRow, "status" | "receiptObjectKey" | "receiptNo">,
): boolean {
  return missingReceipt(p) || !p.receiptNo
}

// Editable until it arrives.
export function isOpenPurchase(status: PurchaseStatus): boolean {
  return status === "ordered" || status === "shipped"
}

// A PO's rows, searched.
export function searchPoRows(rows: PoMonitorRow[], q: string): PoMonitorRow[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  return rows.filter((r) => {
    const text = [r.itemCode, r.itemName, r.vendorName, r.purchaseNo, r.internalNote]
      .join(" ")
      .toLowerCase()
    return words.every((w) => text.includes(w))
  })
}

// Statuses present, in work order.
export function poRowCounts(
  rows: PoMonitorRow[],
): { status: PoRowStatus; label: string; count: number }[] {
  return PO_ROW_STATUSES.flatMap((status) => {
    const own = rows.filter((r) => r.status === status)
    return own.length > 0 ? [{ status, label: own[0].statusLabel, count: own.length }] : []
  })
}

// Names goods that became stock.
export function receivedText(after: PurchaseRow): string {
  const qtyToStock = (after.lines ?? [])
    .filter((l) => l.kind === "goods" && toNum(l.stockQty) > 0)
    .map((l) => `${formatNumber(l.stockQty)} ${l.unitCode} ${l.itemName}`)
  return qtyToStock.length === 0
    ? "Barang diterima."
    : `Barang diterima. Masuk stok: ${qtyToStock.join(", ")}.`
}

export function movedText(status: PurchaseStatus): string {
  return isOpenPurchase(status)
    ? "Barang dialihkan ke stok, masuk saat barang diterima."
    : "Barang dipindahkan ke stok."
}

// Pindahkan ke Stok qty check.
export function moveError(qty: string, allocated: string): string | null {
  const n = Number(qty)
  if (!(n > 0)) return "Jumlah harus lebih dari 0."
  const max = Number(allocated)
  if (n > max) return `Paling banyak ${formatNumber(max)} sesuai bagian PO.`
  return null
}
