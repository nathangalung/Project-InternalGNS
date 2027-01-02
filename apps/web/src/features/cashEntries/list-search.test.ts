import { describe, expect, it } from "vitest"
import { readList, writeList } from "@/lib/list-search"
import { CASH_FILTERS, cashListSchema, cashParams, validateCashSearch } from "./list-search"

describe("cash entry list search", () => {
  it("reads a plain URL as the defaults", () => {
    expect(readList(cashListSchema, {}).filters).toEqual(CASH_FILTERS)
    expect(validateCashSearch({})).toEqual({})
  })

  it("round-trips every filter", () => {
    const search = {
      q: "modal",
      direction: "in",
      category: "Pinjaman",
      account: 2,
      from: "2026-01-01",
      to: "2026-12-31",
      page: 2,
    } as const
    const state = readList(cashListSchema, search)
    expect(state.filters).toEqual({
      direction: "in",
      category: "Pinjaman",
      accountId: 2,
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
    })
    expect(writeList(cashListSchema, state)).toEqual(search)
  })

  it("drops malformed values", () => {
    expect(
      validateCashSearch({
        direction: "both",
        account: "x",
        category: "",
        from: "1/1/2026",
        to: 2026,
      }),
    ).toEqual({})
  })
})

describe("cashParams", () => {
  it("sends only what narrows", () => {
    expect(cashParams("", CASH_FILTERS, null)).toEqual({
      q: undefined,
      direction: undefined,
      category: undefined,
      dateFrom: undefined,
      dateTo: undefined,
    })
  })

  it("passes every filter and the page", () => {
    expect(
      cashParams(
        "bank",
        {
          direction: "in",
          category: "Modal",
          accountId: 2,
          dateFrom: "2026-09-01",
          dateTo: "2026-09-30",
        },
        { key: "amount", dir: "desc" },
        { limit: 10, offset: 20 },
      ),
    ).toEqual({
      q: "bank",
      direction: "in",
      category: "Modal",
      accountId: 2,
      dateFrom: "2026-09-01",
      dateTo: "2026-09-30",
      sortBy: "amount",
      sortDir: "desc",
      limit: 10,
      offset: 20,
    })
  })
})
