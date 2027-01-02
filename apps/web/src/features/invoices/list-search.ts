import {
  amount,
  compact,
  csvOf,
  isoDay,
  type ListSchema,
  listSearchValidator,
} from "@/lib/list-search"
import type { InvoiceBackendStatus } from "@/types/api"
import type { InvoiceFilterValues } from "./InvoiceFilter"
import type { InvoiceDisplayStatus } from "./types"

export type InvoiceSortKey = "invoiceNo" | "client" | "invoiceDate" | "dueDate" | "total" | "status"

// Filters as URL params.
export type InvoiceFilterSearch = {
  status?: string
  createdFrom?: string
  createdTo?: string
  dueFrom?: string
  dueTo?: string
  min?: string
  max?: string
  // Cancelled, awaiting a Pengganti.
  awaiting?: 1
}

// Filter status by API key.
const STATUS_BY_KEY: Record<InvoiceBackendStatus, InvoiceDisplayStatus> = {
  draft: "DRAFT",
  sent: "SENT",
  paid: "PAID",
  overdue: "OVERDUE",
  cancelled: "CANCELLED",
}
const STATUS_KEYS = Object.keys(STATUS_BY_KEY) as InvoiceBackendStatus[]
const KEY_BY_STATUS = Object.fromEntries(STATUS_KEYS.map((k) => [STATUS_BY_KEY[k], k])) as Record<
  InvoiceDisplayStatus,
  InvoiceBackendStatus
>

function readFilters(raw: Record<string, unknown>): InvoiceFilterValues {
  return {
    createdStart: isoDay(raw.createdFrom) ?? "",
    createdEnd: isoDay(raw.createdTo) ?? "",
    dueStart: isoDay(raw.dueFrom) ?? "",
    dueEnd: isoDay(raw.dueTo) ?? "",
    statuses: csvOf(raw.status, STATUS_KEYS).map((k) => STATUS_BY_KEY[k]),
    minTotal: amount(raw.min) ?? "",
    maxTotal: amount(raw.max) ?? "",
    awaiting: raw.awaiting === 1 || raw.awaiting === "1" || raw.awaiting === true,
  }
}

function writeFilters(f: InvoiceFilterValues): InvoiceFilterSearch {
  return compact({
    status: f.statuses.map((s) => KEY_BY_STATUS[s]).join(",") || undefined,
    createdFrom: isoDay(f.createdStart),
    createdTo: isoDay(f.createdEnd),
    dueFrom: isoDay(f.dueStart),
    dueTo: isoDay(f.dueEnd),
    min: amount(f.minTotal),
    max: amount(f.maxTotal),
    awaiting: f.awaiting ? 1 : undefined,
  })
}

// No filter applied.
export const INVOICE_FILTERS = readFilters({})

// Dibatalkan is cancelled.
export const invoiceListSchema: ListSchema<
  InvoiceFilterValues,
  InvoiceSortKey,
  InvoiceFilterSearch
> = {
  filters: INVOICE_FILTERS,
  sortKeys: ["invoiceNo", "client", "invoiceDate", "dueDate", "total", "status"],
  readFilters,
  writeFilters,
}

export const validateInvoiceSearch = listSearchValidator(invoiceListSchema)
