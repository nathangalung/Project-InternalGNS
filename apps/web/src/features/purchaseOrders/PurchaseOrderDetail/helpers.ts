import { type DiscountLine, filedLines } from "@/features/quotations/discount"
import { ApiError } from "@/lib/api-client"
import { errorMessage, isVersionConflict, problemCode } from "@/lib/errors"
import { type FormErrors, formErrors } from "@/lib/form-errors"
import { toNum } from "@/lib/format"
import type {
  InvoiceBackendStatus,
  PoCompletenessIssue,
  PoIncompleteProblem,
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

export function shortDocNo(no: string): string {
  const slash = no.indexOf("/")
  if (slash === -1) return no
  return `${no.slice(0, slash)}…`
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

// How a PO file previews.
export type PreviewKind = "pdf" | "image" | "none"

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "webp"])

// Preview kind by file extension.
export function previewKind(fileName: string | undefined): PreviewKind {
  const name = (fileName ?? "").toLowerCase()
  const dot = name.lastIndexOf(".")
  const ext = dot < 0 ? "" : name.slice(dot + 1)
  if (ext === "pdf") return "pdf"
  return IMAGE_EXT.has(ext) ? "image" : "none"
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
  "Data PO sudah diubah pengguna lain. Halaman dimuat ulang, periksa lalu simpan kembali."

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
