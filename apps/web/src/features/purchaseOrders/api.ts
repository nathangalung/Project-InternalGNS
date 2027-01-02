import { safeFileName } from "@/features/invoices/download"
import {
  apiList,
  apiRequest,
  buildQuery,
  downloadPdf,
  downloadXlsx,
  nullOn404,
  type PaginatedList,
} from "@/lib/api-client"
import type {
  PoBackendStatus,
  PoCancelDeliveredInput,
  PoClientInput,
  PoDeliveryNoteInput,
  PoDeliveryNoteNumber,
  PoDetailsInput,
  PoFileInput,
  PoReadiness,
  PoSaved,
  PoStatusEvent,
  PoStatusInput,
  PoUpdateItemsInput,
  PresignFileDownload,
  PresignUpload,
  PurchaseOrderItemRow,
  PurchaseOrderRow,
  StockMovement,
  StockTakeInput,
} from "@/types/api"
import type { PoSortKey } from "./list-search"

export type { PresignFileDownload, PresignUpload } from "@/types/api"

export type ListParams = {
  q?: string
  status?: PoBackendStatus | string
  dateFrom?: string
  dateTo?: string
  minTotal?: string
  maxTotal?: string
  sortBy?: PoSortKey | "createdAt"
  sortDir?: "asc" | "desc"
  limit?: number
  offset?: number
}

export async function list(params: ListParams = {}): Promise<PaginatedList<PurchaseOrderRow>> {
  const qs = buildQuery(params)
  return apiList<PurchaseOrderRow>({ path: `/purchase-orders${qs ? `?${qs}` : ""}` })
}

// Filtered list XLSX of delivery notes.
export function exportXlsx(params: ListParams = {}): Promise<void> {
  const qs = buildQuery(params)
  return downloadXlsx(
    `/purchase-orders/export.xlsx${qs ? `?${qs}` : ""}`,
    "purchase-order-export.xlsx",
  )
}

// Goods lines for the label printer.
export function downloadLabels(id: number, poNumber?: string): Promise<void> {
  const name = safeFileName(`Label ${poNumber ?? ""}`.trim())
  return downloadXlsx(`/purchase-orders/${id}/labels.xlsx`, `${name}.xlsx`)
}

// Surat Jalan PDF, first download issues number.
export function downloadDeliveryNote(id: number, fileName: string): Promise<void> {
  return downloadPdf(`/purchase-orders/${id}/delivery-note.pdf`, fileName)
}

export async function listItems(id: number): Promise<PurchaseOrderItemRow[]> {
  return apiRequest<PurchaseOrderItemRow[]>({ path: `/purchase-orders/${id}/items` })
}

// What blocks the next move
export async function readiness(id: number): Promise<PoReadiness> {
  return apiRequest<PoReadiness>({ path: `/purchase-orders/${id}/readiness` })
}

// Issues the number so files name it.
export async function deliveryNoteNumber(id: number): Promise<PoDeliveryNoteNumber> {
  return apiRequest<PoDeliveryNoteNumber>({ path: `/purchase-orders/${id}/delivery-note/number` })
}

export async function getByQuotation(quotationId: number): Promise<PurchaseOrderRow | null> {
  return nullOn404(() =>
    apiRequest<PurchaseOrderRow>({ path: `/purchase-orders/by-quotation/${quotationId}` }),
  )
}

// Note is required for CANCELLED.
export async function changeStatus(
  id: number,
  status: PoBackendStatus,
  note?: string,
): Promise<void> {
  await apiRequest<void>({
    path: `/purchase-orders/${id}/status`,
    method: "PATCH",
    body: (note ? { status, note } : { status }) satisfies PoStatusInput,
  })
}

export async function presignCancelUpload(id: number, fileName: string): Promise<PresignUpload> {
  const qs = new URLSearchParams({ fileName }).toString()
  return apiRequest<PresignUpload>({
    path: `/purchase-orders/${id}/cancel-document/upload-url?${qs}`,
  })
}

export async function presignCancelDownload(id: number): Promise<PresignFileDownload> {
  return apiRequest<PresignFileDownload>({
    path: `/purchase-orders/${id}/cancel-document/download-url`,
  })
}

// Voids a delivered PO and its invoice.
export async function cancelDelivered(
  id: number,
  input: PoCancelDeliveredInput,
  rowVersion: number,
): Promise<void> {
  await apiRequest({
    path: `/purchase-orders/${id}/cancel-delivered`,
    method: "POST",
    body: input,
    headers: { "If-Match": String(rowVersion) },
  })
}

// Status timeline, oldest first.
export async function listHistory(id: number): Promise<PoStatusEvent[]> {
  return apiRequest<PoStatusEvent[]>({ path: `/purchase-orders/${id}/history` })
}

// Detach the file, back to PENDING.
export async function removeFile(id: number): Promise<void> {
  await apiRequest<void>({ path: `/purchase-orders/${id}/file`, method: "DELETE" })
}

export async function updateFile(id: number, payload: PoFileInput): Promise<void> {
  await apiRequest<void>({
    path: `/purchase-orders/${id}/file`,
    method: "PATCH",
    body: payload,
  })
}

export async function presignUpload(id: number, fileName: string): Promise<PresignUpload> {
  const qs = new URLSearchParams({ fileName }).toString()
  return apiRequest<PresignUpload>({
    path: `/purchase-orders/${id}/upload-url?${qs}`,
  })
}

export async function presignDownload(id: number): Promise<PresignFileDownload> {
  return apiRequest<PresignFileDownload>({
    path: `/purchase-orders/${id}/download-url`,
  })
}

export async function updateDetails(
  id: number,
  payload: PoDetailsInput,
  rowVersion: number,
): Promise<void> {
  await apiRequest<void>({
    path: `/purchase-orders/${id}/details`,
    method: "PATCH",
    body: payload,
    headers: { "If-Match": String(rowVersion) },
  })
}

// Move the PO to another client.
export async function changeClient(
  id: number,
  input: PoClientInput,
  rowVersion: number,
): Promise<PoSaved> {
  return apiRequest<PoSaved>({
    path: `/purchase-orders/${id}/client`,
    method: "PATCH",
    body: input,
    headers: { "If-Match": String(rowVersion) },
  })
}

// Row notes, only sent rows change.
export async function updateDeliveryNote(
  id: number,
  input: PoDeliveryNoteInput,
  rowVersion: number,
): Promise<PoSaved> {
  return apiRequest<PoSaved>({
    path: `/purchase-orders/${id}/delivery-note`,
    method: "PATCH",
    body: input,
    headers: { "If-Match": String(rowVersion) },
  })
}

export async function updateItems(
  id: number,
  input: PoUpdateItemsInput,
  rowVersion: number,
): Promise<PoSaved> {
  return apiRequest<PoSaved>({
    path: `/purchase-orders/${id}/items`,
    method: "PUT",
    body: input,
    headers: { "If-Match": String(rowVersion) },
  })
}

// Returns a take to stock.
export async function returnToStock(input: StockTakeInput): Promise<StockMovement> {
  return apiRequest<StockMovement>({ path: "/stock/returns", method: "POST", body: input })
}
