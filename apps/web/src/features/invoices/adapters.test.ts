import { describe, expect, it } from "vitest"
import { totalLineProfit } from "@/features/quotations/QuotationDetail/lineProfit"
import type { InvoiceItemRow } from "@/types/api"
import { invoiceItemsToProducts, invoiceItemsToShipping } from "./adapters"

function line(over: Partial<InvoiceItemRow>): InvoiceItemRow {
  return {
    id: 1,
    invoiceId: 9,
    lineType: "product",
    itemName: "Rope",
    qty: "2",
    unitPrice: "900",
    ...over,
  }
}

describe("invoiceItemsToProducts", () => {
  it("shows the gross price and nets profit on the billed price", () => {
    const [p] = invoiceItemsToProducts([
      line({ id: 7, offeredItemId: 42, grossUnitPrice: "1000", costPrice: "600", itemCode: "A1" }),
    ])
    expect(p).toMatchObject({
      itemId: 42,
      lineId: 7,
      impaCode: "A1",
      name: "Rope",
      qty: 2,
      unitPrice: 1000,
      unitProfit: 300,
    })
  })

  it("takes profit from the billed line, as the PO page does", () => {
    const [p] = invoiceItemsToProducts([
      line({
        qty: "1000",
        grossUnitPrice: "1250",
        unitPrice: "1238.13",
        dpp: "1238125.00",
        costPrice: "1000",
      }),
    ])
    expect(totalLineProfit([p])).toBeCloseTo(238125, 2)
  })

  it("keeps free-text lines unlinked", () => {
    const [p] = invoiceItemsToProducts([line({})])
    expect(p).toMatchObject({ itemId: undefined, unitPrice: 900 })
  })

  it("skips shipping lines", () => {
    expect(invoiceItemsToProducts([line({ lineType: "shipping" })])).toEqual([])
  })

  it("handles no items", () => {
    expect(invoiceItemsToProducts(undefined)).toEqual([])
  })
})

describe("invoiceItemsToShipping", () => {
  it("totals the first shipping line", () => {
    const ship = invoiceItemsToShipping([
      line({
        lineType: "shipping",
        itemName: "Kirim",
        qty: "1",
        unitPrice: "50000",
        shipDestination: "Batam",
      }),
    ])
    expect(ship).toEqual({ name: "Kirim", deadline: "", unitPrice: 50000, address: "Batam" })
  })

  it("is empty without shipping", () => {
    expect(invoiceItemsToShipping([line({})])).toEqual({ name: "", deadline: "", unitPrice: 0 })
  })
})

describe("invoiceItemsToShipping destination", () => {
  it("leaves the destination unset when the snapshot has none", () => {
    const ship = invoiceItemsToShipping([
      line({ lineType: "shipping", itemName: "Kirim", qty: "2", unitPrice: "100" }),
    ])
    expect(ship).toEqual({ name: "Kirim", deadline: "", unitPrice: 200, address: undefined })
  })
})
