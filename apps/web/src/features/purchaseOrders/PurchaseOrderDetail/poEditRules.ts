import { ApiError } from "@/lib/api-client"
import { type FormErrors, formErrors } from "@/lib/form-errors"
import type { PurchaseOrderRow } from "@/types/api"
import type { PoStatus } from "../types"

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
