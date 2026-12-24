import { describe, expect, it } from "vitest"
import { readList, writeList } from "@/lib/list-search"
import { PROFIT_FILTERS, profitListSchema, validateProfitSearch } from "./list-search"

describe("profit report search", () => {
  it("reads a plain URL as the defaults", () => {
    const state = readList(profitListSchema, {})
    expect(state.filters).toEqual(PROFIT_FILTERS)
    expect(state.sort).toEqual({ key: "date", dir: "desc" })
    expect(validateProfitSearch({})).toEqual({})
  })

  it("round-trips every filter and sort", () => {
    const search = {
      from: "2026-01-01",
      to: "2026-06-30",
      client: 8,
      label: "actual",
      sort: "margin",
      dir: "asc",
      page: 2,
    } as const
    const state = readList(profitListSchema, search)
    expect(state.filters).toEqual({
      dateFrom: "2026-01-01",
      dateTo: "2026-06-30",
      clientId: 8,
      label: "actual",
    })
    expect(writeList(profitListSchema, state)).toEqual(search)
  })

  it("has no search and drops malformed values", () => {
    expect(
      validateProfitSearch({ q: "abc", label: "lunas", client: "x", to: "2026-02-30" }),
    ).toEqual({})
  })
})
