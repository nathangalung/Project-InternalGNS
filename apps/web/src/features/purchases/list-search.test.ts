import { describe, expect, it } from "vitest"
import { readList, writeList } from "@/lib/list-search"
import {
  NEED_FILTERS,
  needIds,
  needListSchema,
  PO_PROGRESS_FILTERS,
  PURCHASE_FILTERS,
  poProgressListSchema,
  purchaseListSchema,
  purchaseParams,
  validateNeedSearch,
  validatePoProgressSearch,
  validatePoRowSearch,
  validatePurchaseAddSearch,
  validatePurchaseSearch,
} from "./list-search"

describe("purchase list search", () => {
  it("reads a plain URL as the defaults", () => {
    const state = readList(purchaseListSchema, {})
    expect(state.filters).toEqual(PURCHASE_FILTERS)
    expect(state.sort).toEqual({ key: "date", dir: "desc" })
    expect(validatePurchaseSearch({})).toEqual({})
  })

  it("round-trips every filter and sort", () => {
    const search = {
      q: "PB-00001",
      status: "ordered,late",
      vendor: 12,
      from: "2026-12-01",
      to: "2026-12-31",
      nofile: 1,
      sort: "total",
      dir: "asc",
      page: 3,
    } as const
    const state = readList(purchaseListSchema, search)
    expect(state.filters).toEqual({
      statuses: ["ordered", "late"],
      vendorId: 12,
      dateFrom: "2026-12-01",
      dateTo: "2026-12-31",
      noFile: true,
    })
    expect(writeList(purchaseListSchema, state)).toEqual(search)
  })

  it("drops malformed values", () => {
    expect(
      validatePurchaseSearch({ status: "lunas", vendor: "abc", from: "1/12/2026", sort: "vendor" }),
    ).toEqual({})
  })
})

describe("PO list search", () => {
  it("reads a single known status", () => {
    expect(readList(poProgressListSchema, {}).filters).toEqual(PO_PROGRESS_FILTERS)
    expect(validatePoProgressSearch({ status: "late", q: "a" })).toEqual({ status: "late", q: "a" })
    expect(validatePoProgressSearch({ status: "ordered" })).toEqual({})
  })
})

describe("row search of a single PO", () => {
  it("keeps a single known status", () => {
    expect(validatePoRowSearch({ status: "open", q: "tali" })).toEqual({
      status: "open",
      q: "tali",
    })
    expect(validatePoRowSearch({ status: "apa" })).toEqual({})
  })
})

describe("need list search", () => {
  it("reads a plain URL as the defaults", () => {
    expect(readList(needListSchema, {}).filters).toEqual(NEED_FILTERS)
    expect(validateNeedSearch({})).toEqual({})
  })

  it("round-trips client and PO", () => {
    const search = { q: "tali", client: 4, po: 900001 } as const
    const state = readList(needListSchema, search)
    expect(state.filters).toEqual({ clientId: 4, poId: 900001 })
    expect(writeList(needListSchema, state)).toEqual(search)
  })

  it("drops malformed values", () => {
    expect(validateNeedSearch({ client: 0, po: -2 })).toEqual({})
  })
})

describe("purchase add search", () => {
  it("keeps a purchase and valid need ids only", () => {
    expect(validatePurchaseAddSearch({ reorder: "7", needs: "3, 5,x,3,0,9" })).toEqual({
      reorder: 7,
      needs: "3,5,9",
    })
  })

  it("drops what it cannot read", () => {
    expect(validatePurchaseAddSearch({ reorder: "abc", needs: "x," })).toEqual({})
    expect(validatePurchaseAddSearch({ needs: 4 })).toEqual({ needs: "4" })
  })

  it("parses the need ids", () => {
    expect(needIds("3,5,9")).toEqual([3, 5, 9])
    expect(needIds(undefined)).toEqual([])
  })
})

describe("list params", () => {
  it("leaves defaults out", () => {
    expect(purchaseParams("", PURCHASE_FILTERS, null)).toEqual({})
  })

  it("carries every filter, sort and page", () => {
    expect(
      purchaseParams(
        "PB",
        {
          statuses: ["ordered", "received"],
          vendorId: 3,
          dateFrom: "2026-12-01",
          dateTo: "2026-12-31",
          noFile: true,
        },
        { key: "total", dir: "asc" },
        { limit: 10, offset: 20 },
      ),
    ).toEqual({
      q: "PB",
      status: "ordered,received",
      vendorId: 3,
      dateFrom: "2026-12-01",
      dateTo: "2026-12-31",
      noReceipt: 1,
      sortBy: "total",
      sortDir: "asc",
      limit: 10,
      offset: 20,
    })
  })
})
