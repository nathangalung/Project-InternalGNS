import { apiList, apiRequest, buildQuery, type PaginatedList } from "@/lib/api-client"
import type {
  MoveToStockInput,
  PoCoverage,
  PurchaseHistoryEntry,
  PurchaseInput,
  PurchaseNeedRow,
  PurchaseRow,
  PurchaseStatusInput,
} from "@/types/api"
import type { PurchaseSort } from "./list-search"

// Query keys, prefixes invalidate everything.
export const purchaseKeys = {
  all: ["purchases"] as const,
  list: (params: PurchaseParams) => ["purchases", "list", params] as const,
  detail: (id: number) => ["purchases", "detail", id] as const,
  history: (id: number) => ["purchases", id, "history"] as const,
  needs: (params: NeedParams) => ["purchases", "needs", params] as const,
  byPo: (poId: number) => ["purchases", "by-po", poId] as const,
}

export type PurchaseParams = {
  q?: string
  // Comma list of statuses
  status?: string
  vendorId?: number
  dateFrom?: string
  dateTo?: string
  sortBy?: PurchaseSort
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

// Ordered only, the version read.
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

// One PO's purchase state.
export function byPo(poId: number): Promise<PoCoverage> {
  return apiRequest<PoCoverage>({ path: `/purchases/by-po/${poId}` })
}
