import { describe, expect, it } from "vitest"
import { readList, writeList } from "@/lib/list-search"
import {
  STOCK_FILTERS,
  stockLedgerSchema,
  stockListSchema,
  stockParams,
  validateStockLedgerSearch,
  validateStockSearch,
} from "./list-search"

describe("stock list search", () => {
  it("reads a plain URL as the defaults", () => {
    const state = readList(stockListSchema, {})
    expect(state.filters).toEqual(STOCK_FILTERS)
    expect(state.sort).toBeNull()
    expect(validateStockSearch({})).toEqual({})
  })

  it("round-trips the empty toggle and sort", () => {
    const search = { q: "bearing", empty: 1, sort: "value", dir: "desc" } as const
    const state = readList(stockListSchema, search)
    expect(state.filters).toEqual({ showEmpty: true })
    expect(writeList(stockListSchema, state)).toEqual(search)
  })

  it("reads the toggle loosely and drops the rest", () => {
    expect(validateStockSearch({ empty: "1" })).toEqual({ empty: 1 })
    expect(validateStockSearch({ empty: "ya", sort: "vendor" })).toEqual({})
  })
})

describe("stock ledger search", () => {
  it("keeps only the page", () => {
    expect(validateStockLedgerSearch({ page: 2, q: "x", per: 15 })).toEqual({ page: 2, per: 15 })
    expect(readList(stockLedgerSchema, {}).q).toBe("")
  })
})

describe("stock params", () => {
  it("leaves defaults out and carries the rest", () => {
    expect(stockParams("", STOCK_FILTERS, null)).toEqual({})
    expect(
      stockParams(
        "tali",
        { showEmpty: true },
        { key: "qty", dir: "asc" },
        { limit: 10, offset: 0 },
      ),
    ).toEqual({ q: "tali", empty: 1, sortBy: "qty", sortDir: "asc", limit: 10, offset: 0 })
  })
})
