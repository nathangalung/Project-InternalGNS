import {
  apiList,
  apiRequest,
  buildQuery,
  downloadXlsx,
  nullOn404,
  type PaginatedList,
} from "@/lib/api-client"
import type {
  InvoiceBackendRow,
  InvoiceBackendStatus,
  InvoiceDatesSaved,
  InvoiceDescriptionsSaved,
  InvoiceDetail,
  InvoiceItemRow,
  InvoiceLineDescriptionInput,
  InvoiceRecipientSaved,
  InvoiceRoundingInput,
  InvoiceSummary,
  ObjectKeyInput,
  PresignDownload,
  PresignUpload,
  UpdateInvoiceRecipientInput,
} from "@/types/api"
import type { ChangeInvoiceStatusInput, UpdateInvoiceDatesInput } from "./types"

export type PresignAttachmentUpload = PresignUpload
export type PresignAttachmentDownload = PresignDownload

export type ListParams = {
  q?: string
  status?: InvoiceBackendStatus | string
  effectiveStatus?: string
  dateFrom?: string
  dateTo?: string
  dueFrom?: string
  dueTo?: string
  minTotal?: string
  maxTotal?: string
  awaitingReplacement?: "true"
  coretaxExported?: "true"
  sortBy?: "invoiceDate" | "dueDate" | "total" | "createdAt"
  sortDir?: "asc" | "desc"
  limit?: number
  offset?: number
}

export async function list(params: ListParams = {}): Promise<PaginatedList<InvoiceBackendRow>> {
  const qs = buildQuery(params)
  return apiList<InvoiceBackendRow>({ path: `/invoices${qs ? `?${qs}` : ""}` })
}

// Filtered list XLSX download.
export function exportXlsx(params: ListParams = {}): Promise<void> {
  const qs = buildQuery(params)
  return downloadXlsx(`/invoices/export.xlsx${qs ? `?${qs}` : ""}`, "invoice-export.xlsx")
}

// DJP Coretax bulk-import workbook.
export function exportCoretaxXlsx(params: ListParams = {}): Promise<void> {
  const qs = buildQuery(params)
  return downloadXlsx(`/invoices/coretax.xlsx${qs ? `?${qs}` : ""}`, "coretax-export.xlsx")
}

export async function summary(): Promise<InvoiceSummary> {
  return apiRequest<InvoiceSummary>({ path: "/invoices/summary" })
}

export async function listItems(id: number): Promise<InvoiceItemRow[]> {
  return apiRequest<InvoiceItemRow[]>({ path: `/invoices/${id}/items` })
}

// The Pengganti when one exists.
export async function getByQuotation(quotationId: number): Promise<InvoiceDetail | null> {
  return nullOn404(() =>
    apiRequest<InvoiceDetail>({ path: `/invoices/by-quotation/${quotationId}` }),
  )
}

// One invoice by id.
export async function getById(id: number): Promise<InvoiceDetail | null> {
  return nullOn404(() => apiRequest<InvoiceDetail>({ path: `/invoices/${id}` }))
}

export async function changeStatus(id: number, input: ChangeInvoiceStatusInput): Promise<void> {
  await apiRequest<void>({
    path: `/invoices/${id}/status`,
    method: "PATCH",
    body: input,
  })
}

// Pengganti for cancelled invoice.
export async function replace(id: number): Promise<InvoiceDetail> {
  return apiRequest<InvoiceDetail>({ path: `/invoices/${id}/replacement`, method: "POST" })
}

// Returns the new row version.
export async function updateDates(
  id: number,
  input: UpdateInvoiceDatesInput,
  rowVersion: number,
): Promise<InvoiceDatesSaved> {
  return apiRequest<InvoiceDatesSaved>({
    path: `/invoices/${id}/dates`,
    method: "PATCH",
    body: input,
    headers: { "If-Match": String(rowVersion) },
  })
}

// Line descriptions, saved under If-Match.
export async function updateDescriptions(
  id: number,
  lines: InvoiceLineDescriptionInput[],
  rowVersion: number,
): Promise<InvoiceDescriptionsSaved> {
  return apiRequest<InvoiceDescriptionsSaved>({
    path: `/invoices/${id}/descriptions`,
    method: "PATCH",
    body: { lines },
    headers: { "If-Match": String(rowVersion) },
  })
}

// Small total correction, number unchanged.
export async function updateRounding(
  id: number,
  input: InvoiceRoundingInput,
  rowVersion: number,
): Promise<void> {
  await apiRequest({
    path: `/invoices/${id}/rounding`,
    method: "PATCH",
    body: input,
    headers: { "If-Match": String(rowVersion) },
  })
}

// Who the invoice goes to, under If-Match.
export async function updateRecipient(
  id: number,
  input: UpdateInvoiceRecipientInput,
  rowVersion: number,
): Promise<InvoiceRecipientSaved> {
  return apiRequest<InvoiceRecipientSaved>({
    path: `/invoices/${id}/contact`,
    method: "PATCH",
    body: input,
    headers: { "If-Match": String(rowVersion) },
  })
}

export async function presignPaymentProofUpload(
  id: number,
  fileName: string,
): Promise<PresignUpload> {
  const qs = new URLSearchParams({ fileName }).toString()
  return apiRequest<PresignUpload>({ path: `/invoices/${id}/payment-proof/upload-url?${qs}` })
}

export async function presignPaymentProofDownload(id: number): Promise<PresignDownload> {
  return apiRequest<PresignDownload>({ path: `/invoices/${id}/payment-proof/download-url` })
}

export async function presignAttachmentUpload(
  id: number,
  fileName: string,
): Promise<PresignAttachmentUpload> {
  const qs = new URLSearchParams({ fileName }).toString()
  return apiRequest<PresignAttachmentUpload>({
    path: `/invoices/${id}/attachment/upload-url?${qs}`,
  })
}

export async function presignAttachmentDownload(id: number): Promise<PresignAttachmentDownload> {
  return apiRequest<PresignAttachmentDownload>({ path: `/invoices/${id}/attachment/download-url` })
}

export async function updateAttachment(id: number, objectKey: string): Promise<void> {
  await apiRequest<void>({
    path: `/invoices/${id}/attachment`,
    method: "PATCH",
    body: { objectKey } satisfies ObjectKeyInput,
  })
}

// Count of listed invoices already exported.
export async function countCoretaxExported(params: ListParams): Promise<number> {
  const res = await list({ ...params, coretaxExported: "true", limit: 1, offset: 0 })
  return res.total
}
