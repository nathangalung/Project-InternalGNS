import { describe, expect, it } from "vitest"
import type { PurchaseOrderRow } from "@/types/api"
import { poBreakdown } from "./poBreakdown"

describe("poBreakdown", () => {
  const po = {
    discountPct: "10.00",
    poProductTotal: "1000000.00",
    poTotalDiscount: "100000.00",
    poSubtotal: "950000.00",
    poOtherTaxBase: "870833.33",
    poPpnAmount: "104500.00",
    poGrandTotal: "1054500.00",
    poTotalProfit: "200000.00",
  } as PurchaseOrderRow

  // Products 1.000.000 less 100.000, plus shipping 50.000.
  it("reads every figure from the PO, not the quotation", () => {
    expect(poBreakdown(po)).toEqual({
      total: 1050000,
      discounts: [{ label: "Diskon Produk 10%", amount: 100000 }],
      subTotal: 950000,
      otherTaxBase: 870833.33,
      ppn12: 104500,
      totalProfit: 200000,
      grandTotal: 1054500,
    })
  })
})

describe("poBreakdown steps", () => {
  it("shows a row per filed step", () => {
    const po = {
      discountPct: "0.00",
      discountSteps: [
        { kind: "pct", value: "5.00", amount: "50000.00" },
        { kind: "nominal", value: "10000.00", amount: "10000.00" },
      ],
      poTotalDiscount: "60000.00",
      poSubtotal: "940000.00",
    } as PurchaseOrderRow
    expect(poBreakdown(po).discounts).toEqual([
      { label: "Diskon Produk 5%", amount: 50000 },
      { label: "Diskon Produk", amount: 10000 },
    ])
  })
})
