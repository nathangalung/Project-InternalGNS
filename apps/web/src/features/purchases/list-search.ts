import {
  compact,
  csvOf,
  isoDay,
  knownValue,
  type ListSchema,
  type ListSort,
  listSearchValidator,
  positiveInt,
  type RawSearch,
  trimmed,
} from "@/lib/list-search"
import type { PoProgressState, PoRowStatus, PurchaseStatus } from "@/types/api"
import type { PoProgressParams, PurchaseParams } from "./api"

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

export type PurchaseSort = "no" | "date" | "vendor" | "expected" | "receipt" | "total" | "status"

export type PoProgressSort = "no" | "client" | "date" | "done" | "status"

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
  sortKeys: ["no", "date", "vendor", "expected", "receipt", "total", "status"],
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

export type PoProgressView = PoProgressState | "late"

export const PO_PROGRESS_VIEWS: readonly PoProgressView[] = ["need", "waiting", "late", "done"]

export type PoProgressFilterValues = { view: PoProgressView | null }

function readPoProgressFilters(raw: RawSearch): PoProgressFilterValues {
  return { view: knownValue(raw.status, PO_PROGRESS_VIEWS) ?? null }
}

export const PO_PROGRESS_FILTERS = readPoProgressFilters({})

// Newest PO first until sorted.
export const poProgressListSchema: ListSchema<
  PoProgressFilterValues,
  PoProgressSort,
  { status?: PoProgressView }
> = {
  filters: PO_PROGRESS_FILTERS,
  sortKeys: ["no", "client", "date", "done", "status"],
  sort: { key: "date", dir: "desc" },
  readFilters: readPoProgressFilters,
  writeFilters: (f) => compact({ status: f.view ?? undefined }),
}

export const validatePoProgressSearch = listSearchValidator(poProgressListSchema)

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
  return { status: knownValue(raw.status, PO_ROW_STATUSES) ?? null }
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
export type PurchaseAddSearch = { needs?: string; reorder?: number }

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
  return compact({ needs: needs || undefined, reorder: positiveInt(raw.reorder, ID_MAX) })
}

export function poProgressParams(
  search: string,
  view: PoProgressView | null,
  sort: ListSort<PoProgressSort> | null,
  page: { limit: number; offset: number },
): PoProgressParams {
  return {
    q: search || undefined,
    ...(view === "late" ? { late: 1 as const } : { state: view ?? undefined }),
    sortBy: sort?.key,
    sortDir: sort?.dir,
    ...page,
  }
}

// List query from screen state.
export function purchaseParams(
  search: string,
  f: PurchaseFilterValues,
  sort: ListSort<PurchaseSort> | null,
  page?: { limit: number; offset: number },
): PurchaseParams {
  return {
    q: search || undefined,
    status: f.statuses.join(",") || undefined,
    vendorId: f.vendorId ?? undefined,
    dateFrom: f.dateFrom || undefined,
    dateTo: f.dateTo || undefined,
    noReceipt: f.noFile ? 1 : undefined,
    sortBy: sort?.key,
    sortDir: sort?.dir,
    ...page,
  }
}
