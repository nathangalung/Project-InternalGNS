import {
  compact,
  csvOf,
  isoDay,
  type ListSchema,
  listSearchValidator,
  positiveInt,
  type RawSearch,
  trimmed,
} from "@/lib/list-search"
import type { PurchaseStatus } from "@/types/api"

const ID_MAX = Number.MAX_SAFE_INTEGER

// Record id from URL.
function id(v: unknown): number | null {
  return positiveInt(v, ID_MAX) ?? null
}

export const PURCHASE_STATUSES: readonly PurchaseStatus[] = ["ordered", "received", "cancelled"]

export type PurchaseSort = "date" | "no" | "total"

export type PurchaseFilterValues = {
  statuses: PurchaseStatus[]
  vendorId: number | null
  dateFrom: string
  dateTo: string
}

// Filters as URL params.
export type PurchaseFilterSearch = {
  status?: string
  vendor?: number
  from?: string
  to?: string
}

function readPurchaseFilters(raw: RawSearch): PurchaseFilterValues {
  return {
    statuses: csvOf(raw.status, PURCHASE_STATUSES),
    vendorId: id(raw.vendor),
    dateFrom: isoDay(raw.from) ?? "",
    dateTo: isoDay(raw.to) ?? "",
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
    }),
}

export const validatePurchaseSearch = listSearchValidator(purchaseListSchema)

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

// Prefill for Tambah Pembelian.
export type PurchaseAddSearch = { po?: number; needs?: string }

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
  return compact({ po: positiveInt(raw.po, ID_MAX), needs: needs || undefined })
}
