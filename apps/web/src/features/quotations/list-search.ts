import {
  amount,
  compact,
  csvOf,
  isoDay,
  type ListSchema,
  listSearchValidator,
} from "@/lib/list-search"
import {
  QUOTATION_STATUSES,
  type QuotationStatusLabel,
  quotationStatusFromLabel,
  quotationStatusLabel,
} from "@/lib/status"
import type { SortableRowKey } from "./QuotationList/quotationRow"

// Quotation list filters.
export type QuotationListFilters = {
  startDate: string
  endDate: string
  statuses: QuotationStatusLabel[]
  minTotal: string
  maxTotal: string
}

// Filters as URL params.
export type QuotationFilterSearch = {
  status?: string
  from?: string
  to?: string
  min?: string
  max?: string
}

const SORT_KEYS: readonly SortableRowKey[] = [
  "displayNo",
  "client",
  "date",
  "totalCost",
  "total",
  "status",
]

function readFilters(raw: Record<string, unknown>): QuotationListFilters {
  return {
    startDate: isoDay(raw.from) ?? "",
    endDate: isoDay(raw.to) ?? "",
    statuses: csvOf(raw.status, QUOTATION_STATUSES).map(quotationStatusLabel),
    minTotal: amount(raw.min) ?? "",
    maxTotal: amount(raw.max) ?? "",
  }
}

function writeFilters(f: QuotationListFilters): QuotationFilterSearch {
  return compact({
    status: f.statuses.map(quotationStatusFromLabel).join(",") || undefined,
    from: isoDay(f.startDate),
    to: isoDay(f.endDate),
    min: amount(f.minTotal),
    max: amount(f.maxTotal),
  })
}

// No filter applied.
export const QUOTATION_FILTERS = readFilters({})

// Statuses go by key, not label.
export const quotationListSchema: ListSchema<
  QuotationListFilters,
  SortableRowKey,
  QuotationFilterSearch
> = {
  filters: QUOTATION_FILTERS,
  sortKeys: SORT_KEYS,
  readFilters,
  writeFilters,
}

export const validateQuotationSearch = listSearchValidator(quotationListSchema)
