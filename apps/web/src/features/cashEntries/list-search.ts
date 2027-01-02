import {
  compact,
  isoDay,
  knownValue,
  type ListSchema,
  type ListSort,
  listSearchValidator,
  positiveInt,
  trimmed,
} from "@/lib/list-search"
import type { CashDirection } from "@/types/api"
import type { CashEntryParams } from "./api"

export type DirectionFilter = CashDirection | "all"

export type CashSort = "date" | "direction" | "account" | "category" | "amount"

// List filters.
export type CashFilterValues = {
  direction: DirectionFilter
  category: string
  accountId: number | null
  dateFrom: string
  dateTo: string
}

// Filters with nothing applied.
export const CASH_FILTERS: CashFilterValues = {
  direction: "all",
  category: "",
  accountId: null,
  dateFrom: "",
  dateTo: "",
}

// Filters as URL params.
export type CashFilterSearch = {
  direction?: CashDirection
  category?: string
  account?: number
  from?: string
  to?: string
}

const DIRECTIONS: readonly CashDirection[] = ["in", "out"]

// Newest day first until sorted.
export const cashListSchema: ListSchema<CashFilterValues, CashSort, CashFilterSearch> = {
  filters: CASH_FILTERS,
  sortKeys: ["date", "direction", "account", "category", "amount"],
  sort: { key: "date", dir: "desc" },
  readFilters: (raw) => ({
    direction: knownValue(raw.direction, DIRECTIONS) ?? "all",
    category: trimmed(raw.category) ?? "",
    accountId: positiveInt(raw.account, Number.MAX_SAFE_INTEGER) ?? null,
    dateFrom: isoDay(raw.from) ?? "",
    dateTo: isoDay(raw.to) ?? "",
  }),
  writeFilters: (f) =>
    compact({
      direction: f.direction === "all" ? undefined : f.direction,
      category: trimmed(f.category),
      account: f.accountId ?? undefined,
      from: isoDay(f.dateFrom),
      to: isoDay(f.dateTo),
    }),
}

export const validateCashSearch = listSearchValidator(cashListSchema)

// List query from screen state.
export function cashParams(
  search: string,
  f: CashFilterValues,
  sort: ListSort<CashSort> | null,
  page?: { limit: number; offset: number },
): CashEntryParams {
  return {
    q: search || undefined,
    direction: f.direction === "all" ? undefined : f.direction,
    category: f.category || undefined,
    accountId: f.accountId ?? undefined,
    dateFrom: f.dateFrom || undefined,
    dateTo: f.dateTo || undefined,
    sortBy: sort?.key,
    sortDir: sort?.dir,
    ...page,
  }
}
