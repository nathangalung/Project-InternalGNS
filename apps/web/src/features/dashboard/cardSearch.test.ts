import { describe, expect, it } from "vitest"
import { validateInvoiceSearch } from "@/features/invoices/list-search"
import { validatePoSearch } from "@/features/purchaseOrders/list-search"
import { validateQuotationSearch } from "@/features/quotations/list-search"
import { ACTIVE_PO, documentSearch, dueSoonSearch, invoiceSearch } from "./cardSearch"

// The lists must keep every key.
describe("card and alert links", () => {
  const year = { from: "2026-01-01", to: "2027-01-01" }

  it.each([
    [undefined, null, {}],
    ["paid", null, { status: "paid" }],
    [
      "paid",
      year,
      {
        status: "paid",
        created: "custom",
        createdFrom: "2026-01-01",
        createdTo: "2026-12-31",
      },
    ],
  ])("invoice status %s", (status, period, want) => {
    const search = invoiceSearch(period, status)
    expect(search).toEqual(want)
    expect(validateInvoiceSearch(search)).toEqual(want)
  })

  it("quotation and PO cards carry status and period", () => {
    const range = { preset: "custom", from: "2026-01-01", to: "2026-12-31" }
    expect(documentSearch(null)).toEqual({})
    const rejected = documentSearch(year, "rejected")
    expect(validateQuotationSearch(rejected)).toEqual({ status: "rejected", ...range })
    expect(validatePoSearch(documentSearch(year, ACTIVE_PO))).toEqual({
      status: ACTIVE_PO,
      ...range,
    })
  })

  it("due soon opens today and the next 7 days", () => {
    const want = {
      status: "draft,sent",
      due: "custom",
      dueFrom: "2026-12-28",
      dueTo: "2027-01-04",
    }
    expect(dueSoonSearch("2026-12-28")).toEqual(want)
    expect(validateInvoiceSearch(want)).toEqual(want)
  })
})
