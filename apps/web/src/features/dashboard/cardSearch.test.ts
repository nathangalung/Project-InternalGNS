import { describe, expect, it } from "vitest"
import { validateInvoiceSearch } from "@/features/invoices/list-search"
import { validatePoSearch } from "@/features/purchaseOrders/list-search"
import { validateQuotationSearch } from "@/features/quotations/list-search"
import {
  ACTIVE_PO,
  documentSearch,
  dueSoonSearch,
  invoiceSearch,
  unansweredSearch,
} from "./cardSearch"

// The lists must keep every key.
describe("card and alert links", () => {
  const year = { from: "2026-01-01", to: "2027-01-01" }

  it("invoice status carries its days", () => {
    const days = { createdFrom: "2026-01-01", createdTo: "2026-12-31" }
    expect(validateInvoiceSearch(invoiceSearch(year))).toEqual(days)
    expect(validateInvoiceSearch(invoiceSearch(year, "paid"))).toEqual({ status: "paid", ...days })
  })

  it("quotation and PO cards carry status and period", () => {
    const range = { from: "2026-01-01", to: "2026-12-31" }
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
      dueFrom: "2026-12-28",
      dueTo: "2027-01-04",
    }
    expect(dueSoonSearch("2026-12-28")).toEqual(want)
    expect(validateInvoiceSearch(want)).toEqual(want)
  })

  it("unanswered opens 7 to 90 days back", () => {
    const want = { status: "sent", from: "2026-09-29", to: "2026-12-21" }
    expect(unansweredSearch("2026-12-28")).toEqual(want)
    expect(validateQuotationSearch(want)).toEqual(want)
  })
})
