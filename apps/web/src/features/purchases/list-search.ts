import {
  compact,
  csvOf,
  isoDay,
  type ListSchema,
  listSearchValidator,
  oneOf,
  positiveInt,
  type RawSearch,
  trimmed,
} from "@/lib/list-search"
import type { PoOrderState, PoRowStatus, PurchaseStatus } from "@/types/api"

const ID_MAX = Number.MAX_SAFE_INTEGER

// Record id from URL.
function id(v: unknown): number | null {
  return positiveInt(v, ID_MAX) ?? null
}

// Terlambat is derived, never stored.
export type PurchaseView = PurchaseStatus | "late"

export const PURCHASE_STATUSES: readonly PurchaseView[] = [
  "ordered",
  "shipped",
  "late",
  "received",
  "cancelled",
]

export type PurchaseSort = "date" | "no" | "total"

export type PurchaseFilterValues = {
  statuses: PurchaseView[]
  vendorId: number | null
  dateFrom: string
  dateTo: string
  // Nota file still to upload.
  noFile: boolean
}

// Filters as URL params.
export type PurchaseFilterSearch = {
  status?: string
  vendor?: number
  from?: string
  to?: string
  nofile?: 1
}

function readPurchaseFilters(raw: RawSearch): PurchaseFilterValues {
  return {
    statuses: csvOf(raw.status, PURCHASE_STATUSES),
    vendorId: id(raw.vendor),
    dateFrom: isoDay(raw.from) ?? "",
    dateTo: isoDay(raw.to) ?? "",
    noFile: String(raw.nofile) === "1",
  }
}

export const PURCHASE_FILTERS = readPurchaseFilters({})

// Newest purchase date first.
export const purchaseListSchema: ListSchema<
  PurchaseFilterValues,
  PurchaseSort,
  PurchaseFilterSearch
> = {
  filters: PURCHASE_FILTERS,
  sortKeys: ["date", "no", "total"],
  sort: { key: "date", dir: "desc" },
  readFilters: readPurchaseFilters,
  writeFilters: (f) =>
    compact({
      status: f.statuses.join(",") || undefined,
      vendor: f.vendorId ?? undefined,
      from: isoDay(f.dateFrom),
      to: isoDay(f.dateTo),
      nofile: f.noFile ? 1 : undefined,
    }),
}

export const validatePurchaseSearch = listSearchValidator(purchaseListSchema)

export type OrderView = PoOrderState | "late"

export const ORDER_VIEWS: readonly OrderView[] = ["need", "waiting", "late", "done"]

export type OrderFilterValues = { view: OrderView | null }

function readOrderFilters(raw: RawSearch): OrderFilterValues {
  return { view: oneOf(raw.status, ORDER_VIEWS) ?? null }
}

export const ORDER_FILTERS = readOrderFilters({})

// Newest PO first, server side.
export const orderListSchema: ListSchema<OrderFilterValues, never, { status?: OrderView }> = {
  filters: ORDER_FILTERS,
  readFilters: readOrderFilters,
  writeFilters: (f) => compact({ status: f.view ?? undefined }),
}

export const validateOrderSearch = listSearchValidator(orderListSchema)

export const PO_ROW_STATUSES: readonly PoRowStatus[] = [
  "open",
  "cancelled",
  "late",
  "ordered",
  "shipped",
  "received",
  "stock",
]

export type PoRowFilterValues = { status: PoRowStatus | null }

function readPoRowFilters(raw: RawSearch): PoRowFilterValues {
  return { status: oneOf(raw.status, PO_ROW_STATUSES) ?? null }
}

export const poRowSchema: ListSchema<PoRowFilterValues, never, { status?: PoRowStatus }> = {
  filters: readPoRowFilters({}),
  readFilters: readPoRowFilters,
  writeFilters: (f) => compact({ status: f.status ?? undefined }),
}

export const validatePoRowSearch = listSearchValidator(poRowSchema)

export type NeedFilterValues = { clientId: number | null; poId: number | null }

export type NeedFilterSearch = { client?: number; po?: number }

function readNeedFilters(raw: RawSearch): NeedFilterValues {
  return { clientId: id(raw.client), poId: id(raw.po) }
}

export const NEED_FILTERS = readNeedFilters({})

// Oldest PO first, server side.
export const needListSchema: ListSchema<NeedFilterValues, never, NeedFilterSearch> = {
  filters: NEED_FILTERS,
  readFilters: readNeedFilters,
  writeFilters: (f) => compact({ client: f.clientId ?? undefined, po: f.poId ?? undefined }),
}

export const validateNeedSearch = listSearchValidator(needListSchema)

// PO lines, or a nota again.
export type PurchaseAddSearch = { needs?: string; again?: number }

// PO line ids, repeats dropped.
export function needIds(csv: string | undefined): number[] {
  const out: number[] = []
  for (const part of (csv ?? "").split(",")) {
    const n = positiveInt(part.trim(), ID_MAX)
    if (n !== undefined && !out.includes(n)) out.push(n)
  }
  return out
}

export function validatePurchaseAddSearch(raw: RawSearch): PurchaseAddSearch {
  const needs = needIds(trimmed(raw.needs)).join(",")
  return compact({ needs: needs || undefined, again: positiveInt(raw.again, ID_MAX) })
}
