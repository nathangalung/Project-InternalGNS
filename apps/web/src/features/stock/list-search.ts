import {
  compact,
  type ListSchema,
  type ListSort,
  listSearchValidator,
  type RawSearch,
} from "@/lib/list-search"
import type { StockParams } from "./api"

export type StockSort = "name" | "unit" | "qty" | "avgCost" | "value" | "lastMoved"

export type StockFilterValues = { showEmpty: boolean }

// Filters as URL params.
export type StockFilterSearch = { empty?: 1 }

function readStockFilters(raw: RawSearch): StockFilterValues {
  return { showEmpty: raw.empty === 1 || raw.empty === "1" }
}

export const STOCK_FILTERS = readStockFilters({})

// Server default sorts by name.
export const stockListSchema: ListSchema<StockFilterValues, StockSort, StockFilterSearch> = {
  filters: STOCK_FILTERS,
  sortKeys: ["name", "unit", "qty", "avgCost", "value", "lastMoved"],
  readFilters: readStockFilters,
  writeFilters: (f) => compact({ empty: f.showEmpty ? 1 : undefined }),
}

export const validateStockSearch = listSearchValidator(stockListSchema)

// Ledger pages newest first.
export const stockLedgerSchema: ListSchema<Record<string, never>> = {
  filters: {},
  searchable: false,
  readFilters: () => ({}),
  writeFilters: () => ({}),
}

export const validateStockLedgerSearch = listSearchValidator(stockLedgerSchema)

// List query from screen state.
export function stockParams(
  search: string,
  f: StockFilterValues,
  sort: ListSort<StockSort> | null,
  page?: { limit: number; offset: number },
): StockParams {
  return {
    q: search || undefined,
    empty: f.showEmpty ? 1 : undefined,
    sortBy: sort?.key,
    sortDir: sort?.dir,
    ...page,
  }
}
