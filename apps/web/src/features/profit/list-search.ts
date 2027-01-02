import {
  compact,
  isoDay,
  knownValue,
  type ListSchema,
  listSearchValidator,
  positiveInt,
  type RawSearch,
} from "@/lib/list-search"

export type ProfitSort =
  "no" | "date" | "client" | "sales" | "cost" | "estimated" | "profit" | "margin" | "status"

export type ProfitLabel = "actual" | "estimate"

const LABELS: readonly ProfitLabel[] = ["actual", "estimate"]

export type ProfitFilterValues = {
  dateFrom: string
  dateTo: string
  clientId: number | null
  label: ProfitLabel | "all"
}

// Filters as URL params.
export type ProfitFilterSearch = {
  from?: string
  to?: string
  client?: number
  label?: ProfitLabel
}

function readProfitFilters(raw: RawSearch): ProfitFilterValues {
  return {
    dateFrom: isoDay(raw.from) ?? "",
    dateTo: isoDay(raw.to) ?? "",
    clientId: positiveInt(raw.client, Number.MAX_SAFE_INTEGER) ?? null,
    label: knownValue(raw.label, LABELS) ?? "all",
  }
}

export const PROFIT_FILTERS = readProfitFilters({})

// Newest PO date first.
export const profitListSchema: ListSchema<ProfitFilterValues, ProfitSort, ProfitFilterSearch> = {
  filters: PROFIT_FILTERS,
  searchable: false,
  sortKeys: ["no", "date", "client", "sales", "cost", "estimated", "profit", "margin", "status"],
  sort: { key: "date", dir: "desc" },
  readFilters: readProfitFilters,
  writeFilters: (f) =>
    compact({
      from: isoDay(f.dateFrom),
      to: isoDay(f.dateTo),
      client: f.clientId ?? undefined,
      label: f.label === "all" ? undefined : f.label,
    }),
}

export const validateProfitSearch = listSearchValidator(profitListSchema)
