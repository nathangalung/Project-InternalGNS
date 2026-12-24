import { compact, type ListSchema, listSearchValidator, type RawSearch } from "@/lib/list-search"

export type StockSort = "name" | "qty" | "value"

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
  sortKeys: ["name", "qty", "value"],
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
