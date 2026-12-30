import {
  compact,
  isoDay,
  type ListSchema,
  listSearchValidator,
  oneOf,
  positiveInt,
  trimmed,
} from "@/lib/list-search"
import type { CashDirection } from "@/types/api"
import { CASH_FILTERS, type CashFilterValues } from "./helpers"

// Filters as URL params.
export type CashFilterSearch = {
  direction?: CashDirection
  category?: string
  account?: number
  from?: string
  to?: string
}

const DIRECTIONS: readonly CashDirection[] = ["in", "out"]

// Search, filters and page.
export const cashListSchema: ListSchema<CashFilterValues, never, CashFilterSearch> = {
  filters: CASH_FILTERS,
  readFilters: (raw) => ({
    direction: oneOf(raw.direction, DIRECTIONS) ?? "all",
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
