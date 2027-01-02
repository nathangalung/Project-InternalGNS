import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { measuresFor, validateDashboardSearch, validateRankingSearch } from "./list-search"

beforeEach(() => vi.useFakeTimers({ now: new Date("2027-01-02T03:00:00Z") }))
afterEach(() => vi.useRealTimers())

it("keeps valid days and a known measure", () => {
  const days = { from: "2026-01-01", to: "2026-06-30" }
  expect(validateDashboardSearch({ ...days, year: 2026 })).toEqual(days)
  expect(validateRankingSearch({ ...days, sort: "profit" })).toEqual({ ...days, sort: "profit" })
  expect(validateRankingSearch({ from: "2026-02-30", sort: "harga" })).toEqual({})
})

it("offers money measures only to roles that see them", () => {
  expect(measuresFor("operational_input")).toEqual(["po", "quotation"])
  expect(measuresFor("finance")).toEqual(["value", "profit", "po", "quotation"])
  expect(measuresFor(undefined)).toEqual(["po", "quotation"])
})
