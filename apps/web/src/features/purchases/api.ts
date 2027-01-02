import { apiList, apiRequest, buildQuery, downloadPdf, type PaginatedList } from "@/lib/api-client"
import type {
  MoveToStockInput,
  PoCoverage,
  PoProgressRow,
  PresignDownload,
  PresignUpload,
  PurchaseHistoryEntry,
  PurchaseInput,
  PurchaseNeedRow,
  PurchaseRow,
  PurchaseStatusInput,
} from "@/types/api"
import type { PoProgressSort, PurchaseSort } from "./list-search"

// Query keys, prefixes invalidate everything.
export const purchaseKeys = {
  all: ["purchases"] as const,
  list: (params: PurchaseParams) => ["purchases", "list", params] as const,
  detail: (id: number) => ["purchases", "detail", id] as const,
  history: (id: number) => ["purchases", id, "history"] as const,
  needs: (params: NeedParams) => ["purchases", "needs", params] as const,
  poProgress: (params: PoProgressParams) => ["purchases", "po-progress", params] as const,
  receipt: (id: number, objectKey: string | undefined) =>
    ["purchases", id, "receipt", objectKey] as const,
  byPo: (poId: number) => ["purchases", "by-po", poId] as const,
}

export type PurchaseParams = {
  q?: string
  // Comma list of statuses
  status?: string
  vendorId?: number
  dateFrom?: string
  dateTo?: string
  noReceipt?: 1
  sortBy?: PurchaseSort
  sortDir?: "asc" | "desc"
  limit?: number
  offset?: number
}

export type PoProgressParams = {
  q?: string
  // Comma list of states
  state?: string
  late?: 1
  sortBy?: PoProgressSort
  sortDir?: "asc" | "desc"
  limit?: number
  offset?: number
}

export type NeedParams = {
  q?: string
  clientId?: number
  poId?: number
  itemId?: number
  unitId?: number
  // PO line ids
  ids?: number[]
  // Ordered and delivered lines too
  linkable?: 1
  limit?: number
  offset?: number
}

function qs(params: Record<string, Parameters<typeof buildQuery>[0][string]>): string {
  const s = buildQuery(params)
  return s ? `?${s}` : ""
}

export function list(params: PurchaseParams = {}): Promise<PaginatedList<PurchaseRow>> {
  return apiList<PurchaseRow>({ path: `/purchases${qs(params)}` })
}

export function get(id: number): Promise<PurchaseRow> {
  return apiRequest<PurchaseRow>({ path: `/purchases/${id}` })
}

export function create(input: PurchaseInput): Promise<PurchaseRow> {
  return apiRequest<PurchaseRow>({ path: "/purchases", method: "POST", body: input })
}

// Until received, the version read.
export function update(id: number, input: PurchaseInput, rowVersion: number): Promise<PurchaseRow> {
  return apiRequest<PurchaseRow>({
    path: `/purchases/${id}`,
    method: "PUT",
    body: input,
    headers: { "If-Match": String(rowVersion) },
  })
}

export function changeStatus(
  id: number,
  input: PurchaseStatusInput,
  rowVersion: number,
): Promise<PurchaseRow> {
  return apiRequest<PurchaseRow>({
    path: `/purchases/${id}/status`,
    method: "PATCH",
    body: input,
    headers: { "If-Match": String(rowVersion) },
  })
}

// Pindahkan ke Stok.
export function moveToStock(
  id: number,
  lineId: number,
  input: MoveToStockInput,
  rowVersion: number,
): Promise<PurchaseRow> {
  return apiRequest<PurchaseRow>({
    path: `/purchases/${id}/lines/${lineId}/to-stock`,
    method: "POST",
    body: input,
    headers: { "If-Match": String(rowVersion) },
  })
}

export function history(id: number): Promise<PurchaseHistoryEntry[]> {
  return apiRequest<PurchaseHistoryEntry[]>({ path: `/purchases/${id}/history` })
}

// Perlu Dibeli, oldest PO first.
export function needs(params: NeedParams = {}): Promise<PaginatedList<PurchaseNeedRow>> {
  return apiList<PurchaseNeedRow>({ path: `/purchases/needs${qs(params)}` })
}

// A PO's purchase state.
export function byPo(poId: number): Promise<PoCoverage> {
  return apiRequest<PoCoverage>({ path: `/purchases/by-po/${poId}` })
}

// Per PO, newest first.
export function poProgress(params: PoProgressParams = {}): Promise<PaginatedList<PoProgressRow>> {
  return apiList<PoProgressRow>({ path: `/purchases/by-po${qs(params)}` })
}

// Daftar Pembelian without prices.
export function downloadPoPdf(poId: number, fileName: string): Promise<void> {
  return downloadPdf(`/purchases/by-po/${poId}/pdf`, fileName)
}

export function presignReceiptUpload(id: number, fileName: string): Promise<PresignUpload> {
  return apiRequest<PresignUpload>({
    path: `/purchases/${id}/receipt/upload-url${qs({ fileName })}`,
  })
}

export function presignReceiptDownload(id: number): Promise<PresignDownload> {
  return apiRequest<PresignDownload>({ path: `/purchases/${id}/receipt/download-url` })
}

export function attachReceipt(id: number, objectKey: string): Promise<void> {
  return apiRequest<void>({
    path: `/purchases/${id}/receipt`,
    method: "PATCH",
    body: { objectKey },
  })
}
