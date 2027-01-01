import { apiList, apiRequest, buildQuery, type PaginatedList } from "@/lib/api-client"
import type {
  StockAdjustInput,
  StockBalance,
  StockMovement,
  StockOpeningInput,
  StockSummary,
  StockTakeInput,
} from "@/types/api"
import type { StockSort } from "./list-search"

// Query keys, a shared prefix.
export const stockKeys = {
  all: ["stock"] as const,
  list: (params: StockParams) => ["stock", "list", params] as const,
  summary: (params: StockParams) => ["stock", "summary", params] as const,
  balance: (itemId: number, unitId: number) => ["stock", "balance", itemId, unitId] as const,
  movements: (itemId: number, unitId: number, page: PageParams) =>
    ["stock", "movements", itemId, unitId, page] as const,
}

export type PageParams = { limit?: number; offset?: number }

export type StockParams = PageParams & {
  q?: string
  // Lists balances at 0 too
  empty?: 1
  sortBy?: StockSort
  sortDir?: "asc" | "desc"
}

function qs(params: Record<string, string | number | undefined>): string {
  const s = buildQuery(params)
  return s ? `?${s}` : ""
}

export function list(params: StockParams = {}): Promise<PaginatedList<StockBalance>> {
  return apiList<StockBalance>({ path: `/stock${qs(params)}` })
}

// Filter totals, no paging.
export function summary(params: StockParams = {}): Promise<StockSummary> {
  return apiRequest<StockSummary>({
    path: `/stock/summary${qs({ q: params.q, empty: params.empty })}`,
  })
}

export function balance(itemId: number, unitId: number): Promise<StockBalance> {
  return apiRequest<StockBalance>({ path: `/stock/${itemId}/${unitId}` })
}

// Newest first.
export function movements(
  itemId: number,
  unitId: number,
  page: PageParams = {},
): Promise<PaginatedList<StockMovement>> {
  return apiList<StockMovement>({ path: `/stock/${itemId}/${unitId}/movements${qs(page)}` })
}

export function opening(input: StockOpeningInput): Promise<StockMovement> {
  return apiRequest<StockMovement>({ path: "/stock/opening", method: "POST", body: input })
}

export function adjust(input: StockAdjustInput): Promise<StockMovement> {
  return apiRequest<StockMovement>({ path: "/stock/adjustments", method: "POST", body: input })
}

// Ambil dari Stok.
export function take(input: StockTakeInput): Promise<StockMovement> {
  return apiRequest<StockMovement>({ path: "/stock/takes", method: "POST", body: input })
}
