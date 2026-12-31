import { type DiscountLine, filedLines } from "@/features/quotations/discount"
import { ApiError } from "@/lib/api-client"
import { errorMessage, isVersionConflict, problemCode } from "@/lib/errors"
import { type FormErrors, formErrors } from "@/lib/form-errors"
import { formatNumber, formatRupiah, toNum } from "@/lib/format"
import { moneyFromStored } from "@/lib/money-input"
import type {
  InvoiceBackendStatus,
  PoCancelReturn,
  PoCompletenessIssue,
  PoIncompleteProblem,
  PoLineCoverage,
  PoTransition,
  PurchaseOrderRow,
} from "@/types/api"
import type { PoStatus } from "../types"

// PO status -> Indonesian label.
export const PO_LABEL: Record<PoStatus, string> = {
  PENDING: "Pending",
  UPLOADED: "PO Diunggah",
  ON_PROGRESS: "Dalam Progres",
  DELIVERED: "Dikirim",
  CANCELLED: "Dibatalkan",
}

// Badge colours, text at 4.5:1+.
export const PO_STATUS_CONFIG: Record<PoStatus, { bg: string; color: string }> = {
  PENDING: { bg: "#FFE16D", color: "#92400E" },
  UPLOADED: { bg: "#DBEAFE", color: "#1D4ED8" },
  ON_PROGRESS: { bg: "#CEC2FF", color: "#6B21A8" },
  DELIVERED: { bg: "#D1FAE5", color: "#047857" },
  CANCELLED: { bg: "#FEE2E2", color: "#B91C1C" },
}

// Server display order.
export const PO_STATUS_ORDER: PoStatus[] = [
  "PENDING",
  "UPLOADED",
  "ON_PROGRESS",
  "DELIVERED",
  "CANCELLED",
]

// Shown for a numberless PO.
export const PO_NUMBER_MISSING = "Belum ada No. PO"

// Client PO number, else its quotation.
export function poRef(po: { poNumber?: string; quotationNo: string }): string {
  return po.poNumber ?? `PO dari ${po.quotationNo}`
}

// Mirrors fn_update_po_details: work keeps number.
export function poNumberRequired(status: PoStatus): boolean {
  return status === "ON_PROGRESS" || status === "DELIVERED"
}

// Server refusal, shown early.
export const PO_NUMBER_REQUIRED_MESSAGE =
  "No. PO klien wajib diisi untuk PO yang sudah Dalam Progres atau Dikirim."

const PO_DETAILS_FIELDS = ["poNumber", "poDate"] as const
export type PoDetailsErrors = FormErrors<(typeof PO_DETAILS_FIELDS)[number]>

// Field refusals the upload modal shows.
export function poDetailsErrors(err: unknown): PoDetailsErrors | null {
  if (!(err instanceof ApiError) || err.status !== 422) return null
  return formErrors(err, PO_DETAILS_FIELDS, "Gagal memperbarui detail PO.")
}

// What Dikirim sets off.
export function deliveredEffect(products: { hargaSatuan: number }[], shipping: number): string {
  const made = "Invoice langsung dibuat dari data PO ini."
  return shipping > 0 && products.some((p) => p.hargaSatuan > 0)
    ? `${made} Biaya pengiriman ${formatRupiah(shipping)} tidak ikut ditagih di invoice itu.`
    : made
}

// One received line of a cancelled PO.
export type CancelLine = {
  id: number
  name: string
  qty: string
  purchaseNo: string
  vendorName: string
  // To the vendor, else into stock
  back: boolean
  refund: string
}

// Received goods, refund starts at cost.
export function cancelLines(coverage: readonly PoLineCoverage[]): CancelLine[] {
  return coverage
    .filter((l) => l.kind === "goods")
    .flatMap((l) =>
      l.sources
        .filter((s) => s.purchaseStatus === "received" && toNum(s.qty) > 0)
        .map((s) => ({
          id: s.purchaseLineId ?? 0,
          name: l.itemName,
          qty: `${formatNumber(s.qty)} ${l.unitCode ?? ""}`.trim(),
          purchaseNo: s.purchaseNo ?? "",
          vendorName: s.vendorName ?? "",
          back: false,
          refund: moneyFromStored(s.cost),
        })),
    )
}

// Lines going back to their vendor.
export function cancelReturns(lines: readonly CancelLine[]): PoCancelReturn[] {
  return lines
    .filter((l) => l.back)
    .map((l) => ({ purchaseLineId: l.id, refundAmount: l.refund || "0" }))
}

// Server return errors to their line.
export function returnErrors(err: unknown, returns: readonly PoCancelReturn[]) {
  const keys = returns.flatMap((_, i) => [
    `returns[${i}].refundAmount`,
    `returns[${i}].purchaseLineId`,
  ])
  const split = formErrors(
    err,
    ["reason", "documentKey", "refundNote", ...keys],
    "Gagal membatalkan PO.",
  )
  const lines: Record<number, string> = {}
  returns.forEach((r, i) => {
    const text = split.fields[keys[i * 2]] ?? split.fields[keys[i * 2 + 1]]
    if (text) lines[r.purchaseLineId] = text
  })
  const { reason, documentKey, refundNote } = split.fields
  return { reason, documentKey, refundNote, lines, banner: split.banner }
}

// Delivered or cancelled keeps file.
export function isPoFileLocked(status: PoStatus): boolean {
  return status === "DELIVERED" || status === "CANCELLED"
}

// Client editable exactly while Ubah PO is.
export function poClientEditable(po: Pick<PurchaseOrderRow, "status" | "linesLocked">): boolean {
  return po.status !== "CANCELLED" && !po.linesLocked
}

// Why Ubah PO is refused.
export function poEditLockReason(
  po: Pick<PurchaseOrderRow, "status" | "linesLocked">,
): string | null {
  if (!po.linesLocked) return null
  if (po.status === "CANCELLED") return "PO yang dibatalkan tidak dapat diubah."
  if (po.status === "DELIVERED") {
    return "PO yang sudah dikirim hanya bisa diubah jika invoicenya dibatalkan dan invoice pengganti belum diterbitkan."
  }
  return "PO ini tidak dapat diubah."
}

// What the upload modal allows.
export type UploadRules = {
  // Delivered or cancelled keeps its file
  fileLocked: boolean
  // First upload needs a file
  needsFile: boolean
  // False when nothing is left to change
  editable: boolean
}

// Upload modal rules per PO.
export function uploadRules(
  status: PoStatus,
  hasFile: boolean,
  detailsLocked: boolean,
): UploadRules {
  const fileLocked = isPoFileLocked(status)
  return {
    fileLocked,
    needsFile: !fileLocked && !hasFile,
    editable: !(fileLocked && detailsLocked),
  }
}

// First download issues the number.
export function canDownloadDeliveryNote(po: Pick<PurchaseOrderRow, "status">): boolean {
  return po.status === "ON_PROGRESS" || po.status === "DELIVERED"
}

// Download name from stored number.
export function deliveryNoteFileName(deliveryNoteNumber: string): string {
  return `${deliveryNoteNumber.trim().replace(/[^A-Za-z0-9._-]/g, "_")}.pdf`
}

// Filed invoice freezes number, date.
export function isInvoiceFiled(status: InvoiceBackendStatus | undefined): boolean {
  return status === "sent" || status === "paid" || status === "overdue"
}

export const PO_CONFLICT_MESSAGE =
  "Data PO sudah diubah pengguna lain. Periksa versi terbarunya, lalu simpan kembali."

// PO lock refusal code.
export const PO_LOCKED_CODE = "po_locked"

// Locked PO: retrying cannot succeed.
export function isPoLockRefusal(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && problemCode(err) === PO_LOCKED_CODE
}

// Stale save says the page reloaded.
export function poErrorMessage(err: unknown, fallback: string): string {
  return isVersionConflict(err) ? PO_CONFLICT_MESSAGE : errorMessage(err, fallback)
}

// Figures the cost breakdown renders.
export type PoBreakdown = {
  total: number
  // One row per filed discount
  discounts: DiscountLine[]
  subTotal: number
  dppNilaiLain: number
  ppn12: number
  totalProfit: number
  grandTotal: number
}

// Totals from v_po_totals, matching the invoice.
export function poBreakdown(po: PurchaseOrderRow): PoBreakdown {
  const subTotal = toNum(po.poSubtotal)
  const nominalDiskon = toNum(po.poTotalDiscount)
  return {
    total: subTotal + nominalDiskon,
    discounts: filedLines(toNum(po.discountPct), nominalDiskon, po.discountSteps),
    subTotal,
    dppNilaiLain: toNum(po.poDppNilaiLain),
    ppn12: toNum(po.poPpnAmount),
    totalProfit: toNum(po.poTotalProfit),
    grandTotal: toNum(po.poGrandTotal),
  }
}

// Readiness gate problem code.
const PO_INCOMPLETE_CODE = "po_incomplete"

// The gated move offered next
export function nextGatedMove(
  status: PoStatus,
  transitions: PoTransition[] | undefined,
): PoTransition | undefined {
  const to = status === "UPLOADED" ? "ON_PROGRESS" : status === "ON_PROGRESS" ? "DELIVERED" : null
  return to ? transitions?.find((t) => t.to === to) : undefined
}

// Typed gate gaps, null otherwise.
export function completenessIssues(err: unknown): PoCompletenessIssue[] | null {
  if (!(err instanceof ApiError) || err.status !== 422) return null
  const body: Partial<PoIncompleteProblem> | null = err.body
  if (body?.code !== PO_INCOMPLETE_CODE || !Array.isArray(body.issues)) return null
  return body.issues.length > 0 ? body.issues : null
}
