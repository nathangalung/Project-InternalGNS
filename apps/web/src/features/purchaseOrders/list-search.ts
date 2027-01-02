import {
  amount,
  compact,
  csvOf,
  isoDay,
  type ListSchema,
  listSearchValidator,
} from "@/lib/list-search"
import { PO_STATUS_ORDER } from "./PurchaseOrderDetail/poStatus"
import type { PoFilterValues } from "./PurchaseOrderFilter"

export type PoSortKey = "poNumber" | "quotationNo" | "client" | "poDate" | "total" | "status"

// Filters as URL params.
export type PoFilterSearch = {
  status?: string
  from?: string
  to?: string
  min?: string
  max?: string
}

function readFilters(raw: Record<string, unknown>): PoFilterValues {
  return {
    startDate: isoDay(raw.from) ?? "",
    endDate: isoDay(raw.to) ?? "",
    statuses: csvOf(raw.status, PO_STATUS_ORDER),
    minTotal: amount(raw.min) ?? "",
    maxTotal: amount(raw.max) ?? "",
  }
}

function writeFilters(f: PoFilterValues): PoFilterSearch {
  return compact({
    status: f.statuses.join(",") || undefined,
    from: isoDay(f.startDate),
    to: isoDay(f.endDate),
    min: amount(f.minTotal),
    max: amount(f.maxTotal),
  })
}

// No filter applied.
export const PO_FILTERS = readFilters({})

// Newest PO date first until sorted.
export const poListSchema: ListSchema<PoFilterValues, PoSortKey, PoFilterSearch> = {
  filters: PO_FILTERS,
  sortKeys: ["poNumber", "quotationNo", "client", "poDate", "total", "status"],
  sort: { key: "poDate", dir: "desc" },
  readFilters,
  writeFilters,
}

export const validatePoSearch = listSearchValidator(poListSchema)
