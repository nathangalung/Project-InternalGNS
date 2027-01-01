import { describe, expect, it } from "vitest"
import { readList, writeList } from "@/lib/list-search"
import {
  BILL_FILTERS,
  billListSchema,
  currentMonthRange,
  validateBillSearch,
  validateTaxSearch,
} from "./list-search"

describe("bill list search", () => {
  it("opens on what is not settled, oldest due first", () => {
    const state = readList(billListSchema, {})
    expect(state.filters).toEqual({ state: "open", late: false })
    expect(state.sort).toEqual({ key: "due", dir: "asc" })
    expect(BILL_FILTERS).toEqual(state.filters)
    expect(validateBillSearch({})).toEqual({})
  })

  it("round-trips every filter", () => {
    const search = { q: "sinar", state: "paid", late: 1, sort: "amount", dir: "desc" } as const
    expect(writeList(billListSchema, readList(billListSchema, search))).toEqual(search)
  })

  it("drops malformed values", () => {
    expect(validateBillSearch({ state: "x", late: "yes", sort: "name" })).toEqual({})
  })
})

describe("tax period", () => {
  it.each([
    [{}, {}],
    [
      { from: "2026-12-01", to: "2026-12-31" },
      { from: "2026-12-01", to: "2026-12-31" },
    ],
    [{ from: "2026-13-01", to: 5 }, {}],
  ])("%j reads as %j", (raw, want) => {
    expect(validateTaxSearch(raw)).toEqual(want)
  })
})

it("covers whole months", () => {
  expect(currentMonthRange("2026-12-30")).toEqual({ from: "2026-12-01", to: "2026-12-31" })
  expect(currentMonthRange("2028-02-05")).toEqual({ from: "2028-02-01", to: "2028-02-29" })
})
