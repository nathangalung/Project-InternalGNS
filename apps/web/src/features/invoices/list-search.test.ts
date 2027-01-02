import { describe, expect, it } from "vitest"
import { readList, writeList } from "@/lib/list-search"
import { INVOICE_FILTERS, invoiceListSchema, validateInvoiceSearch } from "./list-search"

describe("invoice list search", () => {
  it("reads a plain URL as no filter", () => {
    expect(readList(invoiceListSchema, {}).filters).toMatchObject({
      createdStart: "",
      createdEnd: "",
      dueStart: "",
      dueEnd: "",
      statuses: [],
      minTotal: "",
      maxTotal: "",
    })
    expect(invoiceListSchema.writeFilters(INVOICE_FILTERS)).toEqual({})
    expect(validateInvoiceSearch({})).toEqual({})
  })

  it("reads statuses by their API key", () => {
    const { filters } = readList(invoiceListSchema, { status: "cancelled,overdue,lost" })
    expect(filters.statuses).toEqual(["CANCELLED", "OVERDUE"])
  })

  it("round-trips every filter", () => {
    const search = {
      q: "X/2026",
      status: "paid",
      createdFrom: "2026-01-01",
      createdTo: "2026-06-30",
      dueTo: "2026-07-30",
      min: "100",
      max: "900",
      page: 2,
    } as const
    const state = readList(invoiceListSchema, search)
    expect(state.filters).toMatchObject({
      createdStart: "2026-01-01",
      createdEnd: "2026-06-30",
      dueStart: "",
      dueEnd: "2026-07-30",
      statuses: ["PAID"],
      minTotal: "100",
      maxTotal: "900",
    })
    expect(writeList(invoiceListSchema, state)).toEqual(search)
  })

  it("reads the awaiting replacement queue tolerantly", () => {
    for (const awaiting of [1, "1", true]) {
      expect(readList(invoiceListSchema, { awaiting }).filters.awaiting).toBe(true)
    }
    for (const awaiting of [0, "yes", "", null]) {
      expect(readList(invoiceListSchema, { awaiting }).filters.awaiting).toBe(false)
    }
    const state = readList(invoiceListSchema, { awaiting: 1 })
    expect(writeList(invoiceListSchema, state)).toEqual({ awaiting: 1 })
  })

  it("drops malformed values", () => {
    expect(
      validateInvoiceSearch({
        status: "PAID",
        created: "custom",
        createdFrom: "2026-13-01",
        due: "minggu",
        dueTo: "2026-02-30",
        max: "Rp",
      }),
    ).toEqual({})
  })
})
